//! The Tower climb (src/sim/tower.ts; rules 2 = Kit, rules 3 = equipment, towerGear.ts): today's floors from the public day seed, and
//! a climb of the team floor after floor with HP carried over, Seals, Kit, supplies, the rest every 5th floor. The climb
//! is resumable (`ClimbState` + `climb_floor`), so the program can run one floor per transaction; `climb` runs it whole.
use crate::data::*;
use crate::fixed::{mul_p, rdiv, ONE};
use crate::rng::{Fnv, Rng};
use crate::tower_data::*;
use crate::tower_fight::{tower_fight, BreakSeal, End, FightIn, FightOut, GearFight, HeroIn, Start, TProbe};
use crate::types::Build;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Floor {
    pub n: u8,
    /// MODS index, 255 = none
    pub modi: u8,
    /// MONSTERS index
    pub monster: u8,
    pub kind: u8,
    pub hp_p: i64,
    pub atk_p: i64,
    /// equipment rules (rules 3): the team's equipment counts, its Kit does not
    pub gear: bool,
}

/// drawMods: F11-20 get one modifier each; within a 5-floor block all differ and no two punish the same archetype
pub fn draw_mods(season: u64, day: u64) -> [u8; TOWER_FLOORS] {
    let mut rng = Rng::new(Fnv::new().s("tower-mods").n(season).n(day).get());
    let mut out = [255u8; TOWER_FLOORS];
    let mut b = 10;
    while b < TOWER_FLOORS {
        let mut used = 0u32;
        let mut pool = [0u8; N_MODS];
        let mut np = N_MODS;
        for (k, p) in pool.iter_mut().enumerate() {
            *p = k as u8;
        }
        let mut i = 0;
        while i < 5 && b + i < TOWER_FLOORS {
            let mut ok = [0u8; N_MODS];
            let mut nok = 0;
            for &m in &pool[..np] {
                let h = MOD_HOSTILE[m as usize];
                if h == 0 || used & (1 << h) == 0 {
                    ok[nok] = m;
                    nok += 1;
                }
            }
            let m = if nok > 0 { ok[rng.int(nok as u32) as usize] } else { pool[rng.int(np as u32) as usize] };
            let at = pool[..np].iter().position(|&x| x == m).unwrap();
            pool.copy_within(at + 1..np, at);
            np -= 1;
            let h = MOD_HOSTILE[m as usize];
            if h != 0 {
                used |= 1 << h;
            }
            out[b + i] = m;
            i += 1;
        }
        b += 5;
    }
    out
}

/// floorsFor (`gear` = rules 3, else rules 2): bosses on F5 / F10 / F15 / F20, a normal monster from the floor's pool on the others (never the
/// same one twice in a row). Same season and day → the same floors for everyone.
pub fn floors_for(season: u64, day: u64, gear: bool) -> [Floor; TOWER_FLOORS] {
    let mut rng = Rng::new(Fnv::new().s("tower-floors-v2").n(season).n(day).get());
    let mods = draw_mods(season, day);
    let mut out = [Floor::default(); TOWER_FLOORS];
    let mut prev = 255u8;
    for n in 1..=TOWER_FLOORS {
        let mut id = BOSS_OF[n - 1];
        if id == 255 {
            let mut pool = [0u8; 16];
            let mut np = 0;
            let mut ok = [0u8; 16];
            let mut nok = 0;
            for (k, m) in MONSTERS.iter().enumerate() {
                if m.kind == 0 && n as u8 >= m.floors.0 && n as u8 <= m.floors.1 {
                    pool[np] = k as u8;
                    np += 1;
                    if k as u8 != prev {
                        ok[nok] = k as u8;
                        nok += 1;
                    }
                }
            }
            id = if nok > 0 { ok[rng.int(nok as u32) as usize] } else { pool[rng.int(np as u32) as usize] };
        }
        prev = id;
        out[n - 1] = Floor { n: n as u8, modi: mods[n - 1], monster: id, kind: MONSTERS[id as usize].kind, hp_p: if gear { GEAR_FLOOR_HP_P[n - 1] } else { FLOOR_HP_P[n - 1] }, atk_p: if gear { GEAR_FLOOR_ATK_P[n - 1] } else { FLOOR_ATK_P[n - 1] }, gear };
    }
    out
}

/// what a floor modifier does to the floor's enemy (modStart; soft = rules 3)
fn mod_start(m: u8, s: &mut Start, fatigue_at: &mut i64, soft: bool) {
    match m {
        x if x == MOD_ARMORED => {
            s.take_p[0] = mul_p(s.take_p[0], MOD_ARMORED_TAKE);
            s.take_p[5] = mul_p(s.take_p[5], MOD_ARMORED_TAKE);
        }
        x if x == MOD_EVASIVE => s.dodge += MOD_EVASIVE_DODGE,
        x if x == MOD_REGENERATING => s.regen_p += if soft { MOD_REGEN_SOFT } else { MOD_REGEN_P },
        x if x == MOD_FRENZIED => {
            s.haste_p = if soft { MOD_FRENZY_SOFT } else { MOD_FRENZY_HASTE };
            s.haste_t = MAX_TICKS;
        }
        x if x == MOD_JUGGERNAUT => {
            s.hp_p = mul_p(s.hp_p, MOD_JUGGERNAUT_HP);
            s.atk_p = mul_p(s.atk_p, MOD_JUGGERNAUT_ATK);
        }
        x if x == MOD_GLASS => {
            s.hp_p = mul_p(s.hp_p, MOD_GLASS_HP);
            s.atk_p = mul_p(s.atk_p, if soft { MOD_GLASS_ATK_SOFT } else { MOD_GLASS_ATK });
        }
        x if x == MOD_PURIFYING => {
            s.take_p[2] = mul_p(s.take_p[2], MOD_PURIFY_TAKE);
            s.take_p[3] = mul_p(s.take_p[3], MOD_PURIFY_TAKE);
        }
        x if x == MOD_CRUMBLING => *fatigue_at = MOD_CRUMBLE_AT,
        _ => {}
    }
}

// ---------------- the team ----------------
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct TowerSeal {
    /// LINE_IDS index
    pub line: u8,
    /// grade D (else C)
    pub grade_d: bool,
    pub roll: i64,
    /// timing late (F11+), else early (F1-10)
    pub late: bool,
    pub mutated: bool,
}
#[derive(Clone, Copy, Default)]
pub struct TowerHero {
    pub build: Build,
    pub seal: Option<TowerSeal>,
    /// 0 = no Kit
    pub kit_tier: u8,
    /// a tier-3 Kit's line (LINE_NONE = none)
    pub kit_line: u8,
    /// the working equipment worn (rules 3), packed as towerGear.ts packGear; 0 = none
    pub gear: u16,
}

/// what a hero's equipment gives on a board column (towerGear.ts gearFx)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct GearFx {
    pub hp_p: i64,
    pub atk_p: i64,
    pub ration: i64,
    pub fight: GearFight,
}
pub fn gear_fx(g: u16, band: u8) -> GearFx {
    let mut out = GearFx { hp_p: ONE, atk_p: ONE, ration: 0, fight: GearFight::default() };
    if g == 0 || band == BAND_PURE {
        return out;
    }
    let bits = |at: u16, n: u16| ((g >> at) & ((1 << n) - 1)) as usize;
    let tier = |t: usize| if band == BAND_FAIR && t > FAIR_TIER as usize { FAIR_TIER as usize } else { t };
    let (w, a, c) = (bits(0, 2), bits(7, 2), bits(13, 2));
    out.atk_p = ONE + GEAR_BASE[tier(w)];
    out.hp_p = ONE + GEAR_BASE[tier(a)];
    if bits(15, 1) == 0 {
        out.fight.bar = CHARM_BAR[tier(c)] as u32;
    } else {
        out.ration = CHARM_RATION[tier(c)];
    }
    if band == BAND_FULL {
        let step = |at: u16| core::cmp::min(bits(at, 3), SPECIAL_STEPS - 1);
        let v = |x: i64| x as u32;
        match bits(2, 2) {
            0 => out.fight.boss = v(WEAPON_SP[0][w][step(4)]),
            1 => out.fight.stagger = v(WEAPON_SP[1][w][step(4)]),
            2 => out.fight.normal = v(WEAPON_SP[2][w][step(4)]),
            _ => {}
        }
        if bits(9, 1) == 0 {
            out.fight.front = v(ARMOUR_SP[0][a][step(10)]);
        } else {
            out.fight.low = v(ARMOUR_SP[1][a][step(10)]);
        }
    }
    out
}
pub const SUPPLY_AUTO: u8 = 0;
pub const SUPPLY_HEARTS: u8 = 1;
pub const SUPPLY_NONE: u8 = 2;
#[derive(Clone, Copy, Default)]
pub struct Team {
    /// front, middle, back
    pub heroes: [TowerHero; 3],
    pub supply_rule: u8,
    pub ration: i64,
    pub spare_heart: i64,
}
pub const BAND_PURE: u8 = 0;
pub const BAND_FAIR: u8 = 1;
pub const BAND_FULL: u8 = 2;

/// the Seal's strength on a floor, ppm of its C7 value
pub fn seal_scale(s: &TowerSeal, floor: i64) -> i64 {
    let mut k = (s.roll.clamp(1, 10) * ONE) / 7;
    if s.grade_d {
        k = mul_p(k, SEAL_D_SHARE);
    }
    if s.mutated && (if s.late { floor >= 11 } else { floor <= 10 }) {
        k = mul_p(k, SEAL_MUTATION);
    }
    k
}
/// Seal link (tower.ts sealLink): the multiplier from the skills of the Seal's line in the wearer's build
pub fn seal_link(b: &Build, line: u8) -> i64 {
    let mut n = 0;
    for k in &b.skills[..b.n as usize] {
        if SKILLS[k.id as usize].line == line {
            n += 1;
        }
    }
    let tier = if n >= SEAL_LINK_AT[1] { 2 } else if n >= SEAL_LINK_AT[0] { 1 } else { 0 };
    SEAL_LINK_P[tier]
}
pub fn kit_mult(tier: u8, line: u8, hero: u8) -> i64 {
    if tier == 0 {
        return ONE;
    }
    let mut m = KIT_MULT[tier as usize];
    if tier == 3 {
        m += if HERO_LINE[hero as usize] == line { KIT_T3_ON } else { KIT_T3_OFF };
    }
    m
}
/// max HP of a hero's Tower fighter before gear (the fight's start HP: hero passives and relics included)
/// (= init_fighter's max HP at TOWER_DAY, without building a whole fighter on the 4 KB SBF stack)
pub fn base_max_hp(b: &Build) -> i64 {
    let bits = b.relic_bits();
    let mut m = HERO_MAX_HP[b.hero as usize][TOWER_DAY.clamp(1, DAYS)];
    if bits & (1 << RL_IRONHIDE) != 0 {
        m = mul_p(m, ONE + R_IRONHIDE_P);
    }
    if bits & (1 << RL_GLASSCANNON) != 0 {
        m = core::cmp::max(1, mul_p(m, R_GLASSHP_P));
    }
    m
}

/// the climb so far: everything that carries from floor to floor
/// (repr C: the program keeps it in an account between transactions)
#[repr(C)]
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct ClimbState {
    /// a supply was used at the start of the floor being fought (floor_begin → floor_end)
    pub floor_supply: bool,
    pub band: u8,
    pub hp: [i64; 3],
    pub max_hp: [i64; 3],
    pub hp_p: [i64; 3],
    pub atk_p: [i64; 3],
    pub ration: i64,
    pub spare_heart: i64,
    pub used_ration: i64,
    pub used_heart: i64,
    pub clean_floors: i64,
    /// highest floor cleared (0 = none)
    pub reached: u8,
    /// floors fought so far
    pub fought: u8,
    pub done: bool,
    /// the last floor fought: cleared, the monster's HP and max HP at the end, each hero's HP and max HP at the end
    pub last_cleared: bool,
    pub last_foe: i64,
    pub last_foe_max: i64,
    pub last_hp: [i64; 3],
    pub last_max: [i64; 3],
    pub last_ticks: i64,
}

fn seals_of(team: &Team, band: u8) -> [Option<TowerSeal>; 3] {
    if band == BAND_PURE {
        [None; 3]
    } else {
        [team.heroes[0].seal, team.heroes[1].seal, team.heroes[2].seal]
    }
}

/// a climb's start (tower.ts climb, before the first floor; `gear` = rules 3). Panics on a team that is not 3 different
/// heroes.
pub fn climb_start(team: &Team, band: u8, gear: bool) -> ClimbState {
    let h = &team.heroes;
    assert!(h[0].build.hero != h[1].build.hero && h[0].build.hero != h[2].build.hero && h[1].build.hero != h[2].build.hero, "tower: a team is 3 different heroes");
    let cap = BAND_CAP[band as usize];
    let mut c = ClimbState { band, ..ClimbState::default() };
    for i in 0..3 {
        let g = if band == BAND_PURE { ONE } else { core::cmp::min(cap, kit_mult(h[i].kit_tier, h[i].kit_line, h[i].build.hero)) };
        let fx = gear_fx(h[i].gear, band);
        (c.hp_p[i], c.atk_p[i]) = if gear { (fx.hp_p, fx.atk_p) } else { (g, g) };
        c.max_hp[i] = core::cmp::max(1, mul_p(base_max_hp(&h[i].build), c.hp_p[i]));
        c.hp[i] = c.max_hp[i];
    }
    c.ration = if team.supply_rule == SUPPLY_AUTO { team.ration } else { 0 };
    c.spare_heart = if team.supply_rule == SUPPLY_NONE { 0 } else { team.spare_heart };
    c
}

/// Fight the next floor of a climb (`floors[c.fought]`); `up_to` = the last floor this climb may fight.
/// `seed` = the climb seed. Returns false (and changes nothing) once the climb is over.
pub fn climb_floor(team: &Team, floors: &[Floor; TOWER_FLOORS], seed: u32, c: &mut ClimbState, up_to: usize, probe: Option<&mut dyn TProbe>) -> bool {
    let Some(input) = floor_begin(team, floors, seed, c, up_to) else { return false };
    let r = tower_fight(&input, probe);
    floor_end(team, floors, c, up_to, &r);
    true
}

/// The first half of a floor (a floor run across transactions: floor_begin, the fight in chunks, floor_end): the
/// supplies at the start and the fight's input. None (and the climb marked done) once the climb is over.
pub fn floor_begin(team: &Team, floors: &[Floor; TOWER_FLOORS], seed: u32, c: &mut ClimbState, up_to: usize) -> Option<FightIn> {
    let last = core::cmp::min(up_to, TOWER_FLOORS);
    if c.done || c.fought as usize >= last {
        c.done = true;
        return None;
    }
    let fl = floors[c.fought as usize];
    let n = fl.n as i64;
    let cap = BAND_CAP[c.band as usize];
    let seals = seals_of(team, c.band);
    let holder = |line: u8| (0..3).find(|&i| matches!(seals[i], Some(s) if s.line == line));
    let k = |i: usize| {
        let s = seals[i].as_ref().unwrap();
        mul_p(seal_scale(s, n), seal_link(&team.heroes[i].build, s.line))
    };
    let mut used_supply = false;
    // equipment rules: what each hero wears; the team's best Ration charm counts
    let fx: [GearFx; 3] = core::array::from_fn(|i| gear_fx(if fl.gear { team.heroes[i].gear } else { 0 }, c.band));
    let ration_p = fx.iter().map(|x| x.ration).max().unwrap_or(0);
    // Ration at the floor start: one Ration heals every hero standing under half HP
    let low: [bool; 3] = core::array::from_fn(|i| c.hp[i] > 0 && c.hp[i] * ONE < RATION_BELOW * c.max_hp[i]);
    if low.iter().any(|&x| x) && c.ration > 0 {
        c.ration -= 1;
        c.used_ration += 1;
        used_supply = true;
        for i in 0..3 {
            if low[i] {
                c.hp[i] = core::cmp::min(c.max_hp[i], c.hp[i] + mul_p(c.max_hp[i], mul_p(RATION_HEAL, ONE + ration_p)));
            }
        }
    }
    let front = (0..3).find(|&i| c.hp[i] > 0);
    let mut heroes: [HeroIn; 3] = core::array::from_fn(|i| HeroIn {
        build: team.heroes[i].build,
        start: Start { hp: Some(core::cmp::max(1, c.hp[i])), hp_p: c.hp_p[i], atk_p: c.atk_p[i], ..Start::default() },
        down: c.hp[i] <= 0,
        gear: fx[i].fight,
    });
    for i in 0..3 {
        let Some(s) = seals[i] else { continue };
        // Coin: +1.5% damage per clean floor so far (no supply used); rules 2 clamps Kit and Coin together,
        // equipment and Coin add up
        if s.line == 8 && c.clean_floors > 0 && c.hp[i] > 0 {
            let cc = core::cmp::min(mul_p(SEAL_COIN_MAX, k(i)), mul_p(SEAL_COIN_STEP, k(i)) * c.clean_floors);
            let atk = mul_p(c.atk_p[i], ONE + cc);
            heroes[i].start.atk_p = if fl.gear { atk } else { core::cmp::min(cap, atk) };
        }
        // Tick: the holder's top skill starts charged
        if s.line == 9 && c.hp[i] > 0 {
            heroes[i].start.top_p = mul_p(SEAL_TICK, k(i));
        }
    }
    // Shield: the front hero starts every floor with a shield (while its holder stands)
    if let (Some(si), Some(fi)) = (holder(2), front) {
        if c.hp[si] > 0 {
            heroes[fi].start.shield = core::cmp::max(1, mul_p(mul_p(c.max_hp[fi], SEAL_SHIELD), k(si)));
        }
    }
    let mut foe = Start { hp_p: fl.hp_p, atk_p: fl.atk_p, ..Start::default() };
    let mut fatigue_at = 0;
    if fl.modi != 255 {
        mod_start(fl.modi, &mut foe, &mut fatigue_at, fl.gear);
    }
    let mut bs = [BreakSeal::default(); 3];
    let mut nbs = 0;
    for i in 0..3 {
        if let Some(s) = seals[i] {
            if BREAK_LINES[s.line as usize] {
                bs[nbs] = BreakSeal { slot: i as u8, line: s.line, scale: k(i) };
                nbs += 1;
            }
        }
    }
    let input = FightIn {
        heroes,
        nh: 3,
        monster: fl.monster as usize,
        foe,
        seed: Fnv::new().n(seed as u64).s("floor").n(n as u64).get(),
        fatigue_at,
        seals: bs,
        nseals: nbs,
        hearts: if c.spare_heart > 0 { c.spare_heart } else { 0 },
    };
    c.floor_supply = used_supply;
    Some(input)
}

/// The second half of a floor: the fight's result into the climb (Hearts used, the floor reached, Mend, rest).
pub fn floor_end(team: &Team, floors: &[Floor; TOWER_FLOORS], c: &mut ClimbState, up_to: usize, r: &FightOut) {
    let last = core::cmp::min(up_to, TOWER_FLOORS);
    let fl = floors[c.fought as usize];
    let n = fl.n as i64;
    let seals = seals_of(team, c.band);
    let holder = |line: u8| (0..3).find(|&i| matches!(seals[i], Some(s) if s.line == line));
    let k = |i: usize| {
        let s = seals[i].as_ref().unwrap();
        mul_p(seal_scale(s, n), seal_link(&team.heroes[i].build, s.line))
    };
    let mut used_supply = c.floor_supply;
    c.floor_supply = false;
    c.hp = r.hp;
    c.max_hp = r.max_hp;
    for _ in 0..r.nraised {
        c.spare_heart -= 1;
        c.used_heart += 1;
        used_supply = true;
    }
    let cleared = r.end == End::Clear;
    c.fought += 1;
    c.last_cleared = cleared;
    c.last_foe = r.foe_hp;
    c.last_foe_max = r.foe_max;
    c.last_hp = core::array::from_fn(|i| core::cmp::max(0, c.hp[i]));
    c.last_max = c.max_hp;
    c.last_ticks = r.ticks;
    if !cleared {
        c.done = true;
        return;
    }
    c.reached = fl.n;
    if !used_supply {
        c.clean_floors += 1;
    }
    // Mend: after each floor, the lowest-HP ally heals
    if let Some(mi) = holder(3) {
        if c.hp[mi] > 0 {
            let mut lo: Option<usize> = None;
            for i in 0..3 {
                if c.hp[i] <= 0 {
                    continue;
                }
                lo = match lo {
                    // lower HP share first (cross-multiplied), then the earlier slot
                    Some(j) if c.hp[j] * c.max_hp[i] <= c.hp[i] * c.max_hp[j] => Some(j),
                    _ => Some(i),
                };
            }
            if let Some(l) = lo {
                c.hp[l] = core::cmp::min(c.max_hp[l], c.hp[l] + core::cmp::max(1, mul_p(mul_p(c.max_hp[l], SEAL_MEND), k(mi))));
            }
        }
    }
    // every 5th floor: the heroes still standing heal to full; the fallen stay down
    if n % REST_EVERY == 0 {
        for i in 0..3 {
            if c.hp[i] > 0 {
                c.hp[i] = c.max_hp[i];
            }
        }
    }
    if (0..3).all(|i| c.hp[i] <= 0) || c.fought as usize >= last {
        c.done = true;
    }
}

/// a whole climb (tower.ts climb): `up_to` = TOWER_FLOORS for a full climb
pub fn climb(team: &Team, floors: &[Floor; TOWER_FLOORS], seed: u32, band: u8, up_to: usize) -> ClimbState {
    let mut c = climb_start(team, band, floors[0].gear);
    while climb_floor(team, floors, seed, &mut c, up_to, None) {}
    c
}

/// Board score (routes/tower.ts score): floor cleared × 1e6, then how close the team came on the floor that stopped it
/// (monster HP taken, ppm of its max), or on a full clear the team's HP left after the last fight (ppm of its max)
pub fn score(c: &ClimbState) -> i64 {
    if c.fought == 0 {
        return 0;
    }
    let mut tie = 0;
    if !c.last_cleared {
        if c.last_foe_max > 0 {
            tie = rdiv((c.last_foe_max - c.last_foe) * 999_999, c.last_foe_max);
        }
    } else {
        let total: i64 = c.last_max.iter().sum();
        let left: i64 = c.last_hp.iter().sum();
        tie = rdiv(left * 999_999, core::cmp::max(1, total));
    }
    c.reached as i64 * 1_000_000 + tie.clamp(0, 999_999)
}
