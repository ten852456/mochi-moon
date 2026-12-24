//! The Tower fight (src/sim/towerFight.ts, tower fight v1): 1 to 3 heroes against one designed monster. A rule-for-rule
//! port: the hero half follows combat.rs (same fighter setup, skills, hooks, ultimates, control caps), with every hero's
//! foe being the monster; the monster half is new (moves on cooldowns, timed and HP ultimates, the stagger bar, Seals
//! that fire on a break, the Spare Heart). Heals and shields a hero makes also go to the allies standing.
//! Fighters: heroes 0..nh, the monster at index 3 (`M`). No events, no per-block stats (display only in the TS).
use crate::combat::{dr_of, init_fighter, mul_all, node, Fighter, Kind, MAX_CHAIN, MAX_FREEZE_TICKS, PERM, REACT_MIN, SLOW_CAP_P, FREEZE_DR_DECAY};
use crate::data::*;
use crate::fixed::{ceil_div, mul_p, rdiv, ONE};
use crate::rng::Rng;
use crate::tower_data::*;
use crate::types::*;
use alloc::boxed::Box;

// ---------------- monster data (tower_data.rs) ----------------
#[derive(Clone, Copy)]
pub struct MoveFx {
    /// 0 front, 1 back, 2 all
    pub target: u8,
    /// ppm of a hero's base HP (0 = none)
    pub hit: i64,
    /// (dps ppm of base HP, seconds ppm)
    pub burn: (i64, i64),
    pub poison: (i64, i64),
    /// seconds ppm
    pub freeze: i64,
    /// (share ppm, seconds ppm)
    pub slow: (i64, i64),
    /// ppm of its own max HP
    pub shield: i64,
    pub heal: i64,
    /// (ppm of base HP, seconds ppm)
    pub thorns: (i64, i64),
    /// a move of its own gets add_n more hits per use (-1 = none)
    pub add_move: i8,
    pub add_n: i64,
}
#[derive(Clone, Copy)]
pub struct MonsterMove {
    pub cd_p: i64,
    /// -1 = its cooldown
    pub first_p: i64,
    pub times: i64,
    pub fx: MoveFx,
}
#[derive(Clone, Copy)]
pub struct MonsterUlt {
    pub timed: bool,
    pub cd_p: i64,
    pub windup_p: i64,
    pub at: [i64; 2],
    pub nat: usize,
    pub times: i64,
    pub fx: MoveFx,
}
pub struct MonsterDef {
    /// 0 normal, 1 mini, 2 grand
    pub kind: u8,
    pub floors: (u8, u8),
    pub hp_p: i64,
    /// line bitmasks
    pub weak: u16,
    pub resist: u16,
    pub dodge: i64,
    pub moves: &'static [MonsterMove],
    pub ults: &'static [MonsterUlt],
}

// ---------------- input / output ----------------
/// SideStart (combat.ts): what a floor / the climb sets before the fight. Defaults = nothing set.
#[derive(Clone, Copy)]
pub struct Start {
    pub hp: Option<i64>,
    pub hp_p: i64,
    pub atk_p: i64,
    /// by damage kind (hit, thorns, burn, poison, fatigue, ult)
    pub take_p: [i64; 6],
    pub regen_p: i64,
    pub shield: i64,
    pub dodge: i64,
    pub haste_p: i64,
    pub haste_t: i64,
    pub top_p: i64,
}
impl Default for Start {
    fn default() -> Self {
        Start { hp: None, hp_p: ONE, atk_p: ONE, take_p: [ONE; 6], regen_p: 0, shield: 0, dodge: 0, haste_p: 0, haste_t: 0, top_p: 0 }
    }
}
#[derive(Clone, Copy, Default)]
pub struct BreakSeal {
    pub slot: u8,
    pub line: u8,
    /// ppm of its C7 value
    pub scale: i64,
}
/// in-fight effects of a hero's equipment (towerGear.ts GearFight; ppm, 0 = none)
#[repr(C)]
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct GearFight {
    /// more damage to this floor's kind of monster: `boss` or `normal`, whichever fits it
    pub boss: u32,
    pub normal: u32,
    pub stagger: u32,
    pub front: u32,
    pub low: u32,
    pub bar: u32,
}
/// the same for one fight: the monster is known, so boss / normal is one number
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct GearNow {
    foe: u32,
    stagger: u32,
    front: u32,
    low: u32,
    bar: u32,
}
#[derive(Clone, Copy)]
pub struct HeroIn {
    pub build: Build,
    pub start: Start,
    pub down: bool,
    pub gear: GearFight,
}
pub struct FightIn {
    pub heroes: [HeroIn; 3],
    pub nh: usize,
    /// MONSTERS index
    pub monster: usize,
    pub foe: Start,
    pub seed: u32,
    /// 0 = TOWER_FATIGUE
    pub fatigue_at: i64,
    pub seals: [BreakSeal; 3],
    pub nseals: usize,
    pub hearts: i64,
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum End {
    Clear,
    Wipe,
    Time,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FightOut {
    pub end: End,
    pub ticks: i64,
    pub hp: [i64; 3],
    pub max_hp: [i64; 3],
    pub foe_hp: i64,
    pub foe_max: i64,
    pub breaks: i64,
    /// slots raised by a Spare Heart, in order
    pub raised: [u8; 8],
    pub nraised: usize,
    pub seals_fired: [i64; 10],
    /// what the floor's modifiers saw: damage the monster took by kind, HP it healed, hits it dodged, fatigue reached
    pub dealt: [i64; 6],
    pub foe_healed: i64,
    pub foe_dodged: i64,
    pub fatigue: bool,
}

/// Test hook: the full decision state at the end of every tick (towerFight.ts digestRow layout).
pub trait TProbe {
    fn row(&mut self, row: &[i64]);
    /// (feature cuprof, bench builds only) the remaining-compute counter: the fight then sums the compute of its
    /// parts (PROF_*) and hands them to `prof` at the end instead of digest rows
    #[cfg(feature = "cuprof")]
    fn clock(&self) -> Option<fn() -> u64> {
        None
    }
    #[cfg(feature = "cuprof")]
    fn prof(&mut self, _cu: &[u64; PROF_N], _n: &[u32; PROF_N]) {}
}
/// compute profile parts (feature cuprof): inclusive, nested parts overlap their callers
pub const PROF_N: usize = 24;
pub const PROF_NAMES: [&str; PROF_N] = [
    "act heroes", "monster_act", "react_all", "ult_check", "tick decay", "per second", "dots", "regen", "deal",
    "run_skill", "monster_hit", "give_shield", "heal", "fire_one", "fatigue", "tick end", "hit", "fill", "add dot", "", "probe pair",
    "", "", "",
];
#[cfg(feature = "cuprof")]
macro_rules! prof {
    ($s:expr, $k:expr, $e:expr) => {{
        let c0 = $s.clk();
        let r = $e;
        $s.prof_add($k, c0);
        r
    }};
}
/// tick-level parts (sampled ticks) or, if false, only the cast path (every cast)
#[cfg(feature = "cuprof")]
pub const PROF_TICK: bool = false;
#[cfg(feature = "cuprof")]
macro_rules! prof_t {
    ($s:expr, $k:expr, $e:expr) => {{
        if PROF_TICK {
            prof!($s, $k, $e)
        } else {
            $e
        }
    }};
}
#[cfg(not(feature = "cuprof"))]
macro_rules! prof_t {
    ($s:expr, $k:expr, $e:expr) => {
        $e
    };
}
#[cfg(not(feature = "cuprof"))]
macro_rules! prof {
    ($s:expr, $k:expr, $e:expr) => {
        $e
    };
}
pub struct NoTProbe;
impl TProbe for NoTProbe {
    #[inline(always)]
    fn row(&mut self, _r: &[i64]) {}
}

// ---------------- state ----------------
pub const TDOTS_CAP: usize = 192;
/// DoT stacks with the fighter who applied them
#[derive(Clone, Copy)]
pub struct Dots {
    pub v: [u32; TDOTS_CAP],
    pub t: [u16; TDOTS_CAP],
    pub by: [u8; TDOTS_CAP],
    pub len: usize,
    // kept by every change (the same integers the loops would add up): sum of v, damage still to come, and per owner
    // (fighter index) the sum of v and the stack count
    total: i64,
    to_come: i64,
    own: [i64; 4],
    cnt: [u16; 4],
}
impl Dots {
    fn push(&mut self, v: i64, t: i64, by: usize) {
        assert!(self.len < TDOTS_CAP && (0..=u32::MAX as i64).contains(&v) && (0..=u16::MAX as i64).contains(&t) && by < 4, "dots overflow");
        self.v[self.len] = v as u32;
        self.t[self.len] = t as u16;
        self.by[self.len] = by as u8;
        self.len += 1;
        self.total += v;
        self.to_come += v * ceil_div(t, TPS);
        self.own[by] += v;
        self.cnt[by] += 1;
    }
    #[inline(always)]
    pub fn sum(&self) -> i64 {
        self.total
    }
    #[inline(always)]
    pub fn left(&self) -> i64 {
        self.to_come
    }
    /// owners with stacks (bit = fighter index)
    #[inline(always)]
    fn owners(&self) -> u8 {
        let mut m = 0;
        for w in 0..4 {
            if self.cnt[w] > 0 {
                m |= 1 << w;
            }
        }
        m
    }
    fn remove(&mut self, i: usize) {
        let v = self.v[i] as i64;
        self.total -= v;
        self.to_come -= v * ceil_div(self.t[i] as i64, TPS);
        self.own[self.by[i] as usize] -= v;
        self.cnt[self.by[i] as usize] -= 1;
        for k in i..self.len - 1 {
            self.v[k] = self.v[k + 1];
            self.t[k] = self.t[k + 1];
            self.by[k] = self.by[k + 1];
        }
        self.len -= 1;
    }
    fn clear(&mut self) {
        self.len = 0;
        self.total = 0;
        self.to_come = 0;
        self.own = [0; 4];
        self.cnt = [0; 4];
    }
    fn tick_down(&mut self) {
        let mut w = 0;
        let (mut total, mut to_come, mut own, mut cnt) = (0, 0, [0i64; 4], [0u16; 4]);
        for i in 0..self.len {
            let t = self.t[i] as i64 - TPS;
            if t > 0 {
                let v = self.v[i] as i64;
                let b = self.by[i] as usize;
                self.v[w] = self.v[i];
                self.t[w] = t as u16;
                self.by[w] = self.by[i];
                total += v;
                to_come += v * ceil_div(t, TPS);
                own[b] += v;
                cnt[b] += 1;
                w += 1;
            }
        }
        self.len = w;
        self.total = total;
        self.to_come = to_come;
        self.own = own;
        self.cnt = cnt;
    }
}

/// a Tower fighter: the Arena fighter (its own burns / poisons unused) + owned DoTs and the start modifiers
#[derive(Clone, Copy)]
pub struct TF {
    pub f: Fighter,
    pub burns: Dots,
    pub poisons: Dots,
    pub atk_p: i64,
    pub take_p: [i64; 6],
    /// ONE = none (healP undefined)
    pub heal_p: i64,
    pub regen_p: i64,
}

#[derive(Clone, Copy, Default)]
struct MoveState {
    cd: i64,
    prog: i64,
    times: i64,
}
#[derive(Clone, Copy, Default)]
struct UltState {
    cd: i64,
    prog: i64,
    wind: i64,
    done: usize,
}
#[derive(Clone, Copy, Default)]
struct Fire {
    bi: u8,
    depth: u8,
    from: Option<u8>,
    mult: i64,
    restart: bool,
}
#[derive(Clone, Copy)]
struct BlkSnap {
    id: u8,
    v: u8,
    mark: u8,
    star: u8,
    power: i64,
    dmg: i64,
    shield_on_fire: i64,
    triggers: [u8; 2],
    ntrig: u8,
    adj: [u8; 2],
    nadj: u8,
}
#[derive(Clone, Copy)]
struct Ctx {
    fi: usize,
    power: i64,
    ctl: i64,
    bonus_dmg: i64,
    secs_p: i64,
    in_line: bool,
    /// the skill's line (fills the stagger bar)
    line: u8,
}

const M: usize = 3;
const NO_BY: usize = 255;

#[inline(always)]
fn min(a: i64, b: i64) -> i64 {
    if a < b { a } else { b }
}
#[inline(always)]
fn max(a: i64, b: i64) -> i64 {
    if a > b { a } else { b }
}
#[inline(always)]
fn kix(k: Kind) -> usize {
    match k {
        Kind::Hit => 0,
        Kind::Thorns => 1,
        Kind::Burn => 2,
        Kind::Poison => 3,
        Kind::Fatigue => 4,
        Kind::Ult => 5,
    }
}
const L_BURN: u8 = 4;
const L_POISON: u8 = 5;

#[repr(C)]
pub struct TSim {
    f: [TF; 4],
    // the tick loop: the next tick to play, who moves first, fatigue start / step, how it ended (FIN_*)
    rt: i64,
    first: i64,
    f_start: i64,
    f_step: i64,
    fin: u8,
    nh: usize,
    t: i64,
    f_cap: i64,
    s_cap: i64,
    base: i64,
    m_base: i64,
    def: usize,
    moves: [MoveState; 4],
    nmoves: usize,
    ults: [UltState; 2],
    nults: usize,
    bar: i64,
    bar_max: i64,
    last_fill: i64,
    stagger_t: i64,
    breaks: i64,
    hearts: i64,
    raised: [u8; 8],
    nraised: usize,
    seals: [BreakSeal; 3],
    nseals: usize,
    /// (u16 and the packed `gear`: TSIM_SIZE stays what the wallets' fight slices were made for)
    seals_fired: [u16; 10],
    gear: [GearNow; 3],
    dealt: [i64; 6],
    foe_healed: i64,
    foe_dodged: i64,
    fatigue: bool,
    /// heroes whose ult may still fire (ult_lv > 0, not done; bit = slot): ult_check skips the others
    ult_armed: u8,
    /// HP-ult thresholds of the monster not passed yet: monster_hp_ults is skipped at 0
    hp_ults_left: usize,
    #[cfg(feature = "cuprof")]
    clock: Option<fn() -> u64>,
    #[cfg(feature = "cuprof")]
    prof: [u64; PROF_N],
    #[cfg(feature = "cuprof")]
    pcnt: [u32; PROF_N],
    /// profile this tick (2 in PROF_EVERY: the probes cost ~110 CU a pair)
    #[cfg(feature = "cuprof")]
    pon: bool,
}
#[cfg(feature = "cuprof")]
pub const PROF_EVERY: i64 = 31;

impl TSim {
    #[cfg(feature = "cuprof")]
    #[inline(always)]
    fn clk(&self) -> u64 {
        match self.clock {
            Some(c) if self.pon => c(),
            _ => 0,
        }
    }
    #[cfg(feature = "cuprof")]
    #[inline(always)]
    fn prof_add(&mut self, k: usize, c0: u64) {
        if !self.pon {
            return;
        }
        let now = self.clk();
        self.prof[k] += c0.saturating_sub(now);
        self.pcnt[k] += 1;
    }
    #[inline(always)]
    fn def(&self) -> &'static MonsterDef {
        &MONSTERS[self.def]
    }
    /// heroes standing, front to back
    fn standing(&self) -> ([usize; 3], usize) {
        let mut s = [0usize; 3];
        let mut n = 0;
        for i in 0..self.nh {
            if self.f[i].f.hp > 0 {
                s[n] = i;
                n += 1;
            }
        }
        (s, n)
    }
    fn front(&self) -> Option<usize> {
        let (s, n) = self.standing();
        if n > 0 { Some(s[0]) } else { None }
    }
    /// a hero's foe is the monster; the monster's foe is the front hero (or hero 0)
    fn foe_of(&self, i: usize) -> usize {
        if i == M { self.front().unwrap_or(0) } else { M }
    }
    fn line_of(&self, i: usize) -> u8 {
        if i == M { LINE_NONE } else { HERO_LINE[self.f[i].f.hero as usize] }
    }
    #[inline(always)]
    fn shaking(&self, x: usize) -> bool {
        self.t - self.f[x].f.last_fire >= SHAKE_OFF
    }
    #[inline(always)]
    fn ctl_room(&self, x: usize) -> i64 {
        min(self.f_cap, max(self.t, CTL_MIN_T) / 4) - self.f[x].f.frozen_total
    }
    fn can_control(&self, x: usize) -> bool {
        let f = &self.f[x].f;
        !(f.frozen > 0 || self.t < f.immune_until || self.shaking(x))
    }
    fn controlled(&mut self, x: usize) {
        let t = self.t;
        let f = &mut self.f[x].f;
        for bi in 0..f.nb {
            let b = &f.blocks[bi];
            if b.reacts && t >= b.react_at && !f.pending[..f.npending].contains(&(bi as u8)) {
                f.pending[f.npending] = bi as u8;
                f.npending += 1;
            }
        }
    }
    fn push_thorns(&mut self, i: usize, v: i64, until: i64) {
        let f = &mut self.f[i].f;
        f.thorns.push(v, until);
        if until < PERM && until < f.thorns_next {
            f.thorns_next = until;
        }
    }

    // ---------------- damage ----------------
    /// share_p: share the shield can block; by = the attacker (NO_BY = fatigue / nobody); line fills the bar
    #[inline(always)]
    fn deal(&mut self, target: usize, amount: i64, share_p: i64, kind: Kind, by: usize, line: u8) {
        prof!(self, 8, self.deal_in(target, amount, share_p, kind, by, line))
    }
    fn deal_in(&mut self, target: usize, mut amount: i64, share_p: i64, kind: Kind, by: usize, line: u8) {
        if amount <= 0 || self.f[target].f.hp <= 0 {
            return;
        }
        let atk = if kind == Kind::Fatigue || by == NO_BY { ONE } else { self.f[by].atk_p };
        let mut m = mul_p(atk, self.f[target].take_p[kix(kind)]);
        if target == M && self.stagger_t > 0 && kind != Kind::Fatigue {
            m = mul_p(m, ONE + STAGGER_TAKE);
        }
        // equipment (towerFight.ts deal): a weapon's special on the monster, an armour's on the monster's hits
        if kind != Kind::Fatigue && by != NO_BY {
            if target == M && by != M {
                let g = self.gear[by];
                if g.foe != 0 {
                    m = mul_p(m, ONE + g.foe as i64);
                }
                if g.stagger != 0 && self.stagger_t > 0 {
                    m = mul_p(m, ONE + g.stagger as i64);
                }
            } else if target != M && by == M && kind == Kind::Hit {
                let g = self.gear[target];
                if g.front != 0 && self.front() == Some(target) {
                    m = mul_p(m, ONE - g.front as i64);
                }
                if g.low != 0 && self.f[target].f.hp * 2 < self.f[target].f.max_hp {
                    m = mul_p(m, ONE - g.low as i64);
                }
            }
        }
        if m != ONE {
            amount = if m > 0 { max(1, mul_p(amount, m)) } else { 0 };
        }
        if amount <= 0 {
            return;
        }
        if by != NO_BY && kind != Kind::Fatigue {
            self.f[by].f.dealt_total += amount;
        }
        let x = &mut self.f[target].f;
        let mut blocked = 0;
        if share_p > 0 && x.shield > 0 {
            blocked = min(x.shield, mul_p(amount, share_p));
            x.shield -= blocked;
        }
        x.hp -= amount - blocked;
        if target == M {
            self.dealt[kix(kind)] += amount;
        }
        let reflect = !matches!(kind, Kind::Thorns | Kind::Burn | Kind::Poison | Kind::Fatigue | Kind::Ult);
        if blocked > 0 && by != NO_BY && self.f[target].f.has(RL_SPIKEDSHIELD) && reflect {
            let back = mul_p(blocked, R_SPIKEDSHIELD_P);
            if back > 0 {
                let l = self.line_of(target);
                self.deal(by, back, ONE, Kind::Thorns, target, l);
            }
        }
        let x = &mut self.f[target].f;
        let undying = x.hp <= 0 && x.hero == H_BERSERKER && x.ult_lv > 0 && !x.ult_done;
        if undying {
            x.hp = 1;
            self.fire_ult(target);
        }
        if target != M {
            self.on_damaged(target, kind);
        }
        if target == M && by != NO_BY && by != M && kind != Kind::Fatigue {
            self.fill(amount, line, by);
        }
    }
    /// heroes.ts onDamaged hooks
    fn on_damaged(&mut self, fi: usize, kind: Kind) {
        let hero = self.f[fi].f.hero;
        if hero == H_BERSERKER {
            let me = &mut self.f[fi].f;
            if !matches!(kind, Kind::Burn | Kind::Poison | Kind::Fatigue | Kind::Thorns) && me.hp > 0 {
                me.f_hits_taken += 1;
                if me.f_hits_taken % BERSERKER_HITS == 0 {
                    me.growth.push(ONE, 0);
                }
            }
            let me = &mut self.f[fi].f;
            if me.f_raged == 0 && me.hp > 0 && me.hp * 2 < me.max_hp {
                me.f_raged = 1;
                me.growth.push(2 * ONE, 0);
            }
        } else if hero == H_THORNGUARD {
            let me = &mut self.f[fi].f;
            if matches!(kind, Kind::Burn | Kind::Poison | Kind::Fatigue | Kind::Thorns | Kind::Ult) || me.hp <= 0 {
                return;
            }
            me.f_hits_taken += 1;
            if me.f_hits_taken % 2 == 0 {
                let foe = self.foe_of(fi);
                self.add_poison(foe, 1, THORNGUARD_POISON_SECS_P, fi);
            }
        }
    }

    // ---------------- stagger ----------------
    fn line_mult(&self, line: u8) -> i64 {
        if line >= 16 {
            return ONE;
        }
        let d = self.def();
        if d.weak & (1 << line) != 0 {
            BAR_WEAK
        } else if d.resist & (1 << line) != 0 {
            BAR_RESIST
        } else {
            ONE
        }
    }
    #[inline(always)]
    fn fill(&mut self, n: i64, line: u8, by: usize) {
        prof!(self, 17, self.fill_in(n, line, by))
    }
    fn fill_in(&mut self, mut n: i64, line: u8, by: usize) {
        if self.stagger_t > 0 || self.f[M].f.hp <= 0 || n <= 0 {
            return;
        }
        if by < M && self.gear[by].bar != 0 {
            n = mul_p(n, ONE + self.gear[by].bar as i64);
        }
        let m = self.line_mult(line);
        let winding = self.ults[..self.nults].iter().any(|u| u.wind > 0);
        self.bar += max(1, mul_p(n, if winding { mul_p(m, BAR_WINDUP) } else { m }));
        self.last_fill = self.t;
        if self.bar >= self.bar_max {
            self.break_bar();
        }
    }
    fn fill_ctl(&mut self, ticks: i64, line: u8, by: usize) {
        let n = rdiv(mul_p(self.bar_max, BAR_CTL) * ticks, TPS);
        self.fill(n, line, by);
    }
    fn break_bar(&mut self) {
        self.breaks += 1;
        self.bar = 0;
        self.bar_max = mul_p(self.bar_max, BAR_GROW);
        self.stagger_t = STAGGER_TICKS;
        let d = self.def();
        for k in 0..self.nults {
            if !d.ults[k].timed {
                continue;
            }
            self.ults[k].wind = 0;
            self.ults[k].prog = 0;
        }
        for k in 0..self.nseals {
            let s = self.seals[k];
            self.fire_seal(s);
        }
    }
    fn fire_seal(&mut self, s: BreakSeal) {
        let h = s.slot as usize;
        if h >= self.nh || self.f[h].f.hp <= 0 || self.f[M].f.hp <= 0 {
            return;
        }
        let k = s.scale;
        let line = s.line;
        let fired = match line {
            x if x == L_BURN => {
                for _ in 0..BS_IGNITE_STACKS {
                    self.add_burn(M, max(1, mul_p(mul_p(self.base, BS_IGNITE_DPS), k)), BS_IGNITE_SECS_P, h);
                }
                true
            }
            x if x == L_POISON => {
                for _ in 0..BS_VENOM_STACKS {
                    self.add_poison(M, max(1, mul_p(mul_p(self.base, BS_VENOM_DPS), k)), BS_VENOM_SECS_P, h);
                }
                self.f[M].heal_p = mul_p(self.f[M].heal_p, ONE - mul_p(BS_VENOM_HEAL_CUT, k));
                true
            }
            6 => {
                // ice
                self.stagger_t += max(1, mul_p(BS_FROST_TICKS, k));
                true
            }
            0 => {
                // hit
                let c = ONE + mul_p(BS_CHARGE, k);
                let (st, n) = self.standing();
                for &i in &st[..n] {
                    let f = &mut self.f[i].f;
                    if c >= f.charge {
                        f.charge = c;
                        f.charge_hits = 1;
                    }
                }
                true
            }
            7 => {
                // wind
                let (st, n) = self.standing();
                for &i in &st[..n] {
                    self.add_haste(i, mul_p(BS_TAILWIND, k), BS_TAILWIND_SECS_P);
                }
                true
            }
            1 => {
                // dodge: riposte
                let n = max(1, mul_p(mul_p(self.f[M].f.max_hp, BS_RIPOSTE), k));
                self.deal(M, n, 0, Kind::Hit, h, LINE_NONE);
                true
            }
            _ => false,
        };
        if fired {
            self.seals_fired[line as usize] += 1;
        }
    }

    // ---------------- heals, shields ----------------
    fn melt_shield(&self, i: usize, n: i64) -> i64 {
        let x = &self.f[i];
        if (x.burns.len > 0 || x.poisons.len > 0) && n > 0 { max(1, mul_p(n, BURN_SHIELD_P)) } else { n }
    }
    #[inline(always)]
    fn give_shield(&mut self, i: usize, n: i64, melt: bool, share: bool) {
        prof!(self, 11, self.give_shield_in(i, n, melt, share))
    }
    fn give_shield_in(&mut self, i: usize, n: i64, melt: bool, share: bool) {
        if n <= 0 || self.f[i].f.hp <= 0 {
            return;
        }
        let got = if melt { self.melt_shield(i, n) } else { n };
        self.f[i].f.shield += got;
        self.f[i].f.shield_got += got;
        if share && i != M {
            let (st, k) = self.standing();
            for &a in &st[..k] {
                if a == i {
                    continue;
                }
                let s = self.melt_shield(a, mul_p(n, ALLY_SHARE));
                if s <= 0 {
                    continue;
                }
                self.f[a].f.shield += s;
            }
        }
    }
    fn heal_cut(&self, i: usize, n: i64) -> i64 {
        let mut m = ONE;
        let foe = &self.f[self.foe_of(i)].f;
        let x = &self.f[i];
        if foe.thorns.len > 0 {
            m = mul_p(m, foe.thorns_heal);
        }
        if x.poisons.len > 0 {
            m = mul_p(m, POISON_HEAL_P);
        }
        if x.f.wound_t > 0 {
            m = mul_p(m, ONE - x.f.wound_p);
        }
        m = mul_p(m, x.heal_p);
        if m == ONE { n } else if m > 0 { max(1, mul_p(n, m)) } else { 0 }
    }
    fn share_heal(&mut self, i: usize, n: i64) {
        if i == M {
            return;
        }
        let (st, k) = self.standing();
        for &a in &st[..k] {
            if a == i {
                continue;
            }
            let x = &self.f[a].f;
            let h = min(self.heal_cut(a, mul_p(n, ALLY_SHARE)), x.max_hp - x.hp);
            if h > 0 {
                self.f[a].f.hp += h;
            }
        }
    }

    // ---------------- statuses ----------------
    #[inline(always)]
    fn add_burn(&mut self, foe: usize, d: i64, secs_p: i64, by: usize) {
        prof!(self, 18, self.add_burn_in(foe, d, secs_p, by))
    }
    fn add_burn_in(&mut self, foe: usize, d: i64, secs_p: i64, by: usize) {
        if self.f[foe].f.hp <= 0 {
            return;
        }
        self.f[foe].burns.push(d, rdiv(secs_p * TPS, ONE), by);
    }
    #[inline(always)]
    fn add_poison(&mut self, foe: usize, d: i64, secs_p: i64, by: usize) {
        prof!(self, 18, self.add_poison_in(foe, d, secs_p, by))
    }
    fn add_poison_in(&mut self, foe: usize, d: i64, secs_p: i64, by: usize) {
        if self.f[foe].f.hp <= 0 {
            return;
        }
        self.f[foe].poisons.push(d, rdiv(secs_p * TPS, ONE), by);
    }
    fn add_dodge(&mut self, i: usize, n: i64) {
        let f = &mut self.f[i].f;
        f.dodge = min(f.dodge_cap, f.dodge + n);
    }
    fn add_haste(&mut self, i: usize, mut pct_p: i64, mut secs_p: i64) {
        let f = &mut self.f[i].f;
        if f.has(RL_TAILSPIN) {
            pct_p += 100_000;
            secs_p += R_TAILSPIN_P;
        }
        f.haste_p = min(HASTE_CAP_P, if f.haste_t > 0 { max(f.haste_p, pct_p) } else { pct_p });
        f.haste_t = max(f.haste_t, rdiv(secs_p * TPS, ONE));
    }
    fn add_wound(&mut self, foe: usize, pct_p: i64, secs_p: i64) {
        let x = &mut self.f[foe].f;
        x.wound_p = if x.wound_t > 0 { max(x.wound_p, pct_p) } else { pct_p };
        x.wound_t = max(x.wound_t, rdiv(secs_p * TPS, ONE));
    }
    /// hookApi.woundFoe
    fn wound_foe(&mut self, fi: usize, pct_p: i64, secs_p: i64) {
        let foe = self.foe_of(fi);
        if self.f[foe].f.hp <= 0 {
            return;
        }
        let x = &mut self.f[foe].f;
        x.wound_p = if x.wound_t > 0 { max(x.wound_p, pct_p) } else { pct_p };
        x.wound_t = max(x.wound_t, rdiv(secs_p * TPS, ONE));
    }
    /// the strongest burn / poison stacks first (burns win ties)
    fn remove_dots(&mut self, i: usize, n: i64) -> i64 {
        let x = &mut self.f[i];
        let mut removed = 0;
        let mut r = 0;
        while r < n && (x.burns.len > 0 || x.poisons.len > 0) {
            let (mut best, mut is_burn, mut k) = (-1i64, true, 0usize);
            for j in 0..x.burns.len {
                if x.burns.v[j] as i64 > best {
                    best = x.burns.v[j] as i64;
                    is_burn = true;
                    k = j;
                }
            }
            for j in 0..x.poisons.len {
                if x.poisons.v[j] as i64 > best {
                    best = x.poisons.v[j] as i64;
                    is_burn = false;
                    k = j;
                }
            }
            if is_burn { x.burns.remove(k) } else { x.poisons.remove(k) }
            removed += 1;
            r += 1;
        }
        removed
    }
    fn relic_hit(&mut self, fi: usize) -> i64 {
        let (fhp, fmax, fpois, ffroz) = {
            let x = &self.f[M];
            (x.f.hp, x.f.max_hp, x.poisons.len, x.f.frozen)
        };
        let f = &mut self.f[fi].f;
        let mut m = ONE;
        if f.has(RL_EXECUTIONER) && fhp * 10 < fmax * 4 {
            m = mul_p(m, ONE + R_EXECUTIONER_P);
        }
        if f.has(RL_ROT) && fpois > 0 {
            m = mul_p(m, ONE + R_ROT_P);
        }
        if f.has(RL_BRITTLE) && ffroz > 0 {
            m = mul_p(m, ONE + R_BRITTLE_P);
        }
        if f.has(RL_COUNTERSTEP) && f.f_counter != 0 {
            m = mul_p(m, ONE + R_COUNTERSTEP_P);
            f.f_counter = 0;
        }
        m
    }

    // ---------------- control ----------------
    /// a freeze of t_p ppm ticks lands on foe; returns the ticks added
    fn land_freeze(&mut self, foe: usize, t_p: i64, line: u8, by: usize) -> i64 {
        if !self.can_control(foe) {
            return 0;
        }
        if self.f[foe].f.ignore_freeze {
            self.f[foe].f.ignore_freeze = false;
            return 0;
        }
        let t_p = mul_p(mul_p(t_p, dr_of(self.f[foe].f.freeze_n)), self.f[foe].f.ctl_keep);
        let ticks = max(0, min(min(MAX_FREEZE_TICKS, self.ctl_room(foe)), rdiv(t_p, ONE)));
        let x = &mut self.f[foe].f;
        x.freeze_n += 1;
        let mut added = 0;
        if ticks > x.frozen {
            added = ticks - x.frozen;
            x.frozen_total += added;
            x.frozen = ticks;
        }
        if ticks >= REACT_MIN {
            self.controlled(foe);
        }
        if foe == M && added > 0 {
            self.fill_ctl(added, line, by);
        }
        added
    }
    fn land_slow(&mut self, foe: usize, pct: i64, secs: i64) -> i64 {
        let p = min(SLOW_CAP_P, mul_p(pct, self.f[foe].f.ctl_keep));
        let sh = self.shaking(foe);
        let (t, s_cap) = (self.t, self.s_cap);
        let x = &mut self.f[foe].f;
        x.slow_p = if x.slow_t > 0 { max(x.slow_p, p) } else { p };
        let room = if sh { 0 } else { max(0, min(s_cap, max(t, CTL_MIN_T) / 2) - x.slow_total - x.slow_t) };
        let add = min(room, max(0, ceil_div(secs * TPS, ONE) - x.slow_t));
        if add <= 0 && x.slow_t <= 0 {
            return 0;
        }
        x.slow_t += add;
        if add >= REACT_MIN && p >= 300_000 {
            self.controlled(foe);
        }
        add
    }

    // ---------------- hero ultimates ----------------
    fn ult_cap_p(&self, fi: usize) -> i64 {
        mul_p(self.f[M].f.max_hp * ULT_CAP_P, if self.f[fi].f.ult_lv >= 2 { ULT_LV2_POW_P } else { ONE })
    }
    fn fire_ult(&mut self, fi: usize) {
        let line = self.line_of(fi);
        self.f[fi].f.ult_done = true;
        if fi < 3 {
            self.ult_armed &= !(1 << fi);
        }
        let hero = self.f[fi].f.hero;
        let pow = ULT_POW_P[hero as usize][self.f[fi].f.ult_lv as usize];
        if hero == H_ASSASSIN {
            let mut n_p = min(pow * (self.f[M].f.max_hp - self.f[M].f.hp), self.ult_cap_p(fi));
            if self.f[M].f.dodge > 0 {
                self.f[M].f.dodge -= 1;
                self.f[M].f.dodges += 1;
                self.foe_dodged += 1;
                n_p /= 2;
            }
            self.deal(M, max(1, rdiv(n_p, ONE)), 0, Kind::Ult, fi, line);
        } else if hero == H_DUELIST {
            self.add_haste(fi, pow, 3 * ONE);
            self.add_dodge(fi, 2);
        } else if hero == H_KNIGHT {
            let f = &self.f[fi].f;
            let raw = pow * (f.shield * ONE + f.max_hp * ULT_KNIGHT_HP_P);
            let n = max(1, rdiv(min(raw, self.ult_cap_p(fi) * ONE), ONE * ONE));
            self.deal(M, n, ONE, Kind::Ult, fi, line);
        } else if hero == H_BERSERKER {
            let f = &mut self.f[fi].f;
            let raw = mul_p(f.max_hp, pow);
            let h = min(f.max_hp - f.hp, raw);
            if h > 0 {
                f.hp += h;
            }
            self.share_heal(fi, raw);
            let f = &mut self.f[fi].f;
            let g = max(2, mul_p(mul_p(f.max_hp, ULT_BERSERKER_GROW_P), if f.ult_lv >= 2 { 1_500_000 } else { ONE }));
            f.growth.push(g * ONE, 0);
        } else if hero == H_PYRO {
            let left = self.f[M].burns.left();
            self.deal(M, max(1, mul_p(left, pow)), 0, Kind::Ult, fi, line);
        } else if hero == H_THORNGUARD {
            self.f[fi].f.ult_until = self.t + rdiv(pow * TPS, ONE);
            self.add_wound(M, ONE, pow);
            self.add_poison(M, ULT_THORNGUARD_POISON, pow, fi);
        } else if hero == H_WITCH {
            let mut ticks = rdiv(mul_p(pow * TPS, self.f[M].f.ctl_keep), ONE);
            ticks = max(0, min(ticks, self.ctl_room(M) + self.f[M].f.frozen));
            if ticks > self.f[M].f.frozen {
                let x = &mut self.f[M].f;
                let added = ticks - x.frozen;
                x.frozen_total += added;
                x.frozen = ticks;
                if ticks >= REACT_MIN {
                    self.controlled(M);
                }
                self.fill_ctl(added, line, fi);
            }
            let f = &mut self.f[fi].f;
            let m = if f.ult_lv >= 2 { 2_400_000 } else { 2_000_000 };
            if m >= f.charge {
                f.charge = m;
                f.charge_hits = 1;
            }
        } else if hero == H_LUCKYCAT {
            let n = max(1, rdiv(min(pow * self.f[fi].f.worth, self.ult_cap_p(fi)), ONE));
            self.deal(M, n, ONE, Kind::Ult, fi, line);
            self.give_shield(fi, rdiv(n, 2), true, true);
        } else if hero == H_SAGE {
            self.remove_dots(fi, 99);
            let mut bi = 0;
            while bi < self.f[fi].f.nb && self.f[M].f.hp > 0 && self.f[fi].f.hp > 0 {
                let mut next = [Fire::default(); 8];
                self.fire_one(fi, Fire { bi: bi as u8, depth: MAX_CHAIN, from: None, mult: pow, restart: false }, &mut next);
                bi += 1;
            }
        } else if hero == H_CHRONO {
            let t = self.t;
            self.remove_dots(fi, 99);
            let f = &mut self.f[fi].f;
            for b in &mut f.blocks[..f.nb] {
                b.prog = min(b.cd * ONE, b.prog + mul_p(b.cd, pow) * ONE);
            }
            if f.slow_t > 0 {
                f.slow_t = 0;
                f.slow_p = 0;
            }
            if f.frozen > 0 {
                f.frozen = 0;
                f.immune_until = t + CTL_IMMUNE;
            }
            if f.wound_t > 0 {
                f.wound_t = 0;
            }
        }
    }
    fn ult_ready(&self, fi: usize) -> bool {
        let f = &self.f[fi].f;
        if f.ult_lv <= 0 || f.ult_done || f.hp <= 0 {
            return false;
        }
        let foe = &self.f[M];
        if foe.f.hp <= 0 {
            return false;
        }
        let h = f.hero as usize;
        let need = ULT_TRIG[h][f.ult_lv as usize];
        let need_p = ULT_TRIG_P[h][f.ult_lv as usize];
        match f.hero {
            x if x == H_ASSASSIN => f.big_hit > 0 && foe.f.hp * ONE < foe.f.max_hp * need_p,
            x if x == H_DUELIST => f.dodges >= need,
            x if x == H_KNIGHT => f.shield_got * ONE >= f.max_hp * need_p && f.shield > 0,
            x if x == H_BERSERKER => f.hp * ONE < f.max_hp * need_p,
            x if x == H_PYRO => foe.burns.len as i64 >= need,
            x if x == H_THORNGUARD => f.hits_taken >= need,
            x if x == H_WITCH => f.line_casts >= need,
            x if x == H_CHRONO => f.ctl_landed >= need,
            x if x == H_LUCKYCAT => f.line_casts >= need,
            x if x == H_SAGE => self.t >= need * TPS,
            _ => false,
        }
    }
    fn ult_check(&mut self) {
        if self.t >= ULT_MIN_T && self.ult_armed != 0 {
            for fi in 0..self.nh {
                if self.ult_armed & (1 << fi) != 0 && self.ult_ready(fi) {
                    self.fire_ult(fi);
                }
            }
        }
        if self.hp_ults_left > 0 {
            self.monster_hp_ults();
        }
    }

    // ---------------- hero skills ----------------
    #[inline(always)]
    fn hit(&mut self, c: &Ctx, n: i64, pierce_p: i64, leech_p: i64, sure: bool) -> i64 {
        prof!(self, 16, self.hit_in(c, n, pierce_p, leech_p, sure))
    }
    fn hit_in(&mut self, c: &Ctx, n: i64, pierce_p: i64, leech_p: i64, sure: bool) -> i64 {
        let fi = c.fi;
        if self.f[M].f.hp <= 0 || self.f[fi].f.hp <= 0 {
            return 0;
        }
        let use_charge = self.f[fi].f.charge > ONE && n + c.bonus_dmg >= CHARGE_MIN;
        let mult = if use_charge { self.f[fi].f.charge } else { ONE };
        let mut dmg = rdiv(((n + c.bonus_dmg) * ONE + self.f[fi].f.growth.sum()) * mult, ONE * ONE);
        dmg = self.on_hit(fi, dmg);
        if self.f[fi].f.relics != 0 {
            let m = self.relic_hit(fi);
            dmg = mul_p(dmg, m);
        }
        if self.f[fi].f.has(RL_GLASSCANNON) {
            dmg = min(mul_p(dmg, ONE + R_GLASSDMG_P), max(dmg, dmg + mul_p(self.f[M].f.max_hp, R_GLASSCAP_P)));
        }
        if !sure && self.f[M].f.dodge > 0 {
            self.spend_charge(fi, use_charge);
            self.f[M].f.dodge -= 1;
            self.f[M].f.dodges += 1;
            self.foe_dodged += 1;
            let g = if self.f[fi].f.hero == H_CHRONO && self.f[M].f.slow_t > 0 { CHRONO_GRAZE_P } else { DODGE_GRAZE_P };
            let graze = mul_p(dmg, g);
            if graze > 0 {
                self.deal(M, graze, ONE - pierce_p, Kind::Hit, fi, c.line);
            }
            return -1;
        }
        {
            let f = &mut self.f[fi].f;
            f.big_hit = max(f.big_hit, dmg);
        }
        self.f[M].f.hits_taken += 1;
        self.on_landed(fi);
        self.spend_charge(fi, use_charge);
        if self.f[M].f.shield > 0 && pierce_p < ONE {
            dmg = max(1, mul_p(dmg, ONE - SHIELD_GUARD_P));
        }
        let hp_before = self.f[M].f.hp;
        self.deal(M, dmg, ONE - pierce_p, Kind::Hit, fi, c.line);
        let dealt = max(0, hp_before - max(0, self.f[M].f.hp));
        let leech = leech_p + self.f[fi].f.leech_next;
        self.f[fi].f.leech_next = 0;
        if leech > 0 && dealt > 0 {
            self.heal(c, max(1, mul_p(dealt, leech)));
        }
        let th = min(self.f[M].f.thorns.sum(), ceil_div(dmg * 3, 4));
        if th > 0 && self.f[fi].f.hp > 0 {
            self.deal(fi, th, ONE, Kind::Thorns, M, LINE_NONE);
        }
        dealt
    }
    fn spend_charge(&mut self, fi: usize, used: bool) {
        if !used {
            return;
        }
        let f = &mut self.f[fi].f;
        if f.charge_hits > 1 {
            f.charge_hits -= 1;
        } else {
            f.charge = ONE;
            f.charge_hits = 0;
        }
    }
    fn on_hit(&mut self, fi: usize, dmg: i64) -> i64 {
        let (foe_slowed, foe_frozen) = (self.f[M].f.slow_t > 0, self.f[M].f.frozen > 0);
        let f = &mut self.f[fi].f;
        if f.hero == H_ASSASSIN {
            f.f_hits += 1;
            if f.f_hits == 1 || (ASSASSIN_EVERY > 0 && f.f_hits % ASSASSIN_EVERY == 0) {
                return mul_p(dmg, ASSASSIN_FIRST_P);
            }
        } else if f.hero == H_DUELIST {
            if f.f_counter != 0 {
                f.f_counter = 0;
                return mul_p(dmg, DUELIST_COUNTER_P);
            }
        } else if f.hero == H_CHRONO && (foe_slowed || foe_frozen) {
            return mul_p(dmg, ONE + CHRONO_SLOW_HIT_P);
        }
        dmg
    }
    fn on_landed(&mut self, fi: usize) {
        let hero = self.f[fi].f.hero;
        if hero == H_ASSASSIN {
            self.wound_foe(fi, ASSASSIN_WOUND_P, 2 * ONE);
        } else if hero == H_WITCH && self.f[M].f.frozen > 0 && WITCH_WOUND_P > 0 {
            self.wound_foe(fi, WITCH_WOUND_P, 3 * ONE);
        }
    }
    #[inline(always)]
    fn heal(&mut self, c: &Ctx, n: i64) {
        prof!(self, 12, self.heal_in(c, n))
    }
    fn heal_in(&mut self, c: &Ctx, mut n: i64) {
        let fi = c.fi;
        let x = &self.f[fi];
        let mut m = if x.f.has(RL_VITALITY) { ONE + R_VITALITY_P } else { ONE };
        if self.f[M].f.thorns.len > 0 {
            m = mul_p(m, self.f[M].f.thorns_heal);
        }
        if x.poisons.len > 0 {
            m = mul_p(m, POISON_HEAL_P);
        }
        if x.f.wound_t > 0 {
            m = mul_p(m, ONE - x.f.wound_p);
        }
        m = mul_p(m, x.heal_p);
        let raw = n;
        if m != ONE {
            n = if m > 0 { max(1, mul_p(n, m)) } else { 0 };
        }
        let f = &mut self.f[fi].f;
        let h = min(n, f.max_hp - f.hp);
        if h > 0 {
            f.hp += h;
        }
        self.share_heal(fi, raw);
        let over = mul_p(n - max(0, h), R_OVERFLOW_P);
        if over > 0 && self.f[fi].f.has(RL_OVERFLOW) {
            self.give_shield(fi, over, true, false);
        }
    }
    fn burn(&mut self, c: &Ctx, d: i64, secs_p: i64) {
        let f = &self.f[c.fi].f;
        let s2 = secs_p + if f.has(RL_KINDLING) { R_KINDLING_P } else { 0 };
        let s3 = if f.hero == H_PYRO { rdiv(s2 * PYRO_BURN_P, ONE * ONE) * ONE } else { s2 };
        self.add_burn(M, d, s3, c.fi);
    }
    fn poison(&mut self, c: &Ctx, d: i64, secs_p: i64) {
        let extra = if self.f[c.fi].f.has(RL_VIRULENCE) { R_VIRULENCE } else { 0 };
        self.add_poison(M, d + extra, secs_p, c.fi);
    }
    fn freeze(&mut self, c: &Ctx, secs_p: i64) {
        let fi = c.fi;
        let perma = if self.f[fi].f.has(RL_PERMAFROST) { R_PERMAFROST_P } else { 0 };
        let mut t_p = mul_p((secs_p + perma) * TPS, c.ctl);
        if self.f[fi].f.hero == H_WITCH {
            t_p += WITCH_FREEZE_TICKS * ONE;
        }
        self.land_freeze(M, t_p, c.line, fi);
    }
    fn slow(&mut self, c: &Ctx, pct0: i64, secs0: i64) {
        let fi = c.fi;
        let (mut p0, mut s0) = (pct0, secs0);
        if self.f[fi].f.has(RL_GALE) {
            p0 += R_GALE_P;
            s0 += ONE;
        }
        let s1 = mul_p(s0, c.ctl);
        let (pct, secs) = if self.f[fi].f.hero == H_CHRONO { (p0 + 100_000, s1 + ONE) } else { (p0, s1) };
        if self.land_slow(M, pct, secs) > 0 {
            self.f[fi].f.ctl_landed += 1;
        }
    }
    /// the monster's move and timed-ultimate cooldowns go back (not a wind-up already started)
    fn delay(&mut self, c: &Ctx, secs_p: i64) {
        let fi = c.fi;
        if !self.can_control(M) {
            return;
        }
        let x = &self.f[M].f;
        let t_p = mul_p(mul_p(mul_p(secs_p * TPS, c.ctl), dr_of(x.delay_n)), x.ctl_keep);
        let ticks = max(0, min(self.ctl_room(M), rdiv(t_p, ONE)));
        self.f[M].f.delay_n += 1;
        if ticks > 0 {
            self.f[M].f.frozen_total += ticks;
            for mv in &mut self.moves[..self.nmoves] {
                mv.prog = max(0, mv.prog - ticks * ONE);
            }
            let d = self.def();
            for k in 0..self.nults {
                let u = &mut self.ults[k];
                if d.ults[k].timed && u.wind == 0 {
                    u.prog = max(0, u.prog - ticks * ONE);
                }
            }
            self.f[M].f.immune_until = self.t + CTL_IMMUNE;
            self.f[fi].f.ctl_landed += 1;
            self.fill_ctl(ticks, c.line, fi);
        }
    }
    fn cleanse(&mut self, fi: usize, stacks: i64, dot_only: bool) -> i64 {
        let mut n = self.remove_dots(fi, min(stacks, CLEANSE_MAX));
        if dot_only {
            return n;
        }
        let t = self.t;
        let f = &mut self.f[fi].f;
        if f.wound_t > 0 {
            f.wound_t = 0;
            f.wound_p = 0;
            n += 1;
        }
        if f.slow_t > 0 {
            f.slow_t = 0;
            f.slow_p = 0;
            n += 1;
        }
        if f.frozen > 0 {
            f.frozen = 0;
            f.immune_until = t + CTL_IMMUNE;
            n += 1;
        }
        n
    }
    /// the monster has no growth, hero thorns or charge to steal: its thorns and shield go
    fn dispel(&mut self, times: i64, share_p: i64) -> i64 {
        let x = &mut self.f[M].f;
        let mut n = 0;
        let mut r = 0;
        while r < times && x.thorns.len > 0 {
            x.thorns.pop();
            n += 1;
            r += 1;
        }
        let cut = (x.shield * share_p) / ONE;
        if cut > 0 {
            x.shield -= cut;
            n += 1;
        }
        n
    }

    /// skills.ts execNode with the Tower ctx
    #[inline(always)]
    fn run_skill(&mut self, fi: usize, bi: usize, power: i64, bonus_dmg: i64) {
        prof!(self, 9, self.run_skill_in(fi, bi, power, bonus_dmg))
    }
    fn run_skill_in(&mut self, fi: usize, bi: usize, power: i64, bonus_dmg: i64) {
        let (blk_id, blk_v, blk_in_line) = {
            let b = &self.f[fi].f.blocks[bi];
            (b.id, b.v, b.in_line)
        };
        let sundial = if self.f[fi].f.has(RL_SUNDIAL) { ONE + R_SUNDIAL_P } else { ONE };
        let c = Ctx {
            fi,
            power,
            ctl: min(ONE, power),
            bonus_dmg,
            secs_p: min(TIME_CAP_S * ONE, mul_p(self.t * (ONE / TPS), sundial)),
            in_line: blk_in_line,
            line: SKILLS[blk_id as usize].line,
        };
        let (mut removed, mut tried, mut landed) = (0i64, 0i64, 0i64);
        for e in node(blk_id, blk_v).fx {
            let missed = tried > 0 && landed == 0;
            match *e {
                Eff::Hit(ref h) => {
                    if h.if_slowed && self.f[M].f.slow_t <= 0 {
                        continue;
                    }
                    for _ in 0..h.times {
                        let mut n_p = h.n + h.per_removed * removed;
                        if h.shield_pct > 0 {
                            let used_p = self.f[fi].f.shield * h.shield_pct;
                            n_p += used_p;
                            let spend = rdiv(mul_p(used_p, SHIELD_SPEND_P), ONE);
                            self.f[fi].f.shield = max(0, self.f[fi].f.shield - spend);
                        }
                        if h.thorns_x > 0 {
                            n_p += self.f[fi].f.thorns.sum() * h.thorns_x;
                        }
                        if h.burn_pct > 0 {
                            n_p += self.f[M].burns.left() * h.burn_pct;
                        }
                        if h.poison_pct > 0 {
                            n_p += self.f[M].poisons.left() * h.poison_pct;
                        }
                        if h.per_burn > 0 {
                            n_p += self.f[M].burns.len as i64 * h.per_burn;
                        }
                        if h.per_dodge > 0 {
                            n_p += self.f[fi].f.dodge * h.per_dodge;
                        }
                        if h.per_sec > 0 {
                            n_p += mul_p(c.secs_p, h.per_sec);
                        }
                        if h.per_worth > 0 {
                            n_p += self.f[fi].f.worth * h.per_worth;
                        }
                        if n_p <= 0 {
                            break;
                        }
                        let mut m = ONE;
                        let x = &self.f[M].f;
                        if h.exec_hp > 0 && x.hp * ONE < x.max_hp * h.exec_hp {
                            m = mul_p(m, h.exec_m);
                        }
                        if h.frozen > 0 && x.frozen > 0 {
                            m = mul_p(m, h.frozen);
                        }
                        if h.no_shield > 0 && x.shield <= 0 {
                            m = mul_p(m, h.no_shield);
                        }
                        tried += 1;
                        let amt = max(1, rdiv(mul_p(n_p, m) * c.power, ONE * ONE));
                        let d = self.hit(&c, amt, h.pierce, h.leech, h.sure);
                        if d < 0 {
                            continue;
                        }
                        landed += 1;
                        if h.burn_dps > 0 {
                            let dps = max(1, rdiv(h.burn_dps * c.power, ONE * ONE));
                            self.burn(&c, dps, h.burn_secs);
                        }
                        if h.poison_dps > 0 {
                            let dps = max(1, rdiv(h.poison_dps * c.power, ONE * ONE));
                            self.poison(&c, dps, h.poison_secs);
                        }
                    }
                }
                Eff::Shield { n, per_sec, per_worth } => {
                    let amt = max(1, rdiv((n + mul_p(c.secs_p, per_sec) + per_worth * self.f[fi].f.worth) * c.power, ONE * ONE));
                    self.give_shield(fi, amt, true, true);
                }
                Eff::Heal { n, per_sec, per_worth } => {
                    let amt = max(1, rdiv((n + mul_p(c.secs_p, per_sec) + per_worth * self.f[fi].f.worth) * c.power, ONE * ONE));
                    self.heal(&c, amt);
                }
                Eff::Accel { pct, min: mn } => {
                    let b = &mut self.f[fi].f.blocks[bi];
                    b.cd = max(mul_p(b.cd0, mn), b.cd - mul_p(b.cd0, pct));
                }
                Eff::Burn { dps, secs, growth_half, stacks } => {
                    for _ in 0..stacks {
                        let g = if growth_half { self.f[fi].f.growth.sum() / (2 * ONE) } else { 0 };
                        let d = max(1, rdiv((dps + g * ONE) * c.power, ONE * ONE));
                        self.burn(&c, d, secs);
                    }
                }
                Eff::Poison { dps, secs, stacks } => {
                    for _ in 0..stacks {
                        let d = max(1, rdiv(dps * c.power, ONE * ONE));
                        self.poison(&c, d, secs);
                    }
                }
                Eff::Freeze(secs) => {
                    if !missed {
                        self.freeze(&c, secs);
                    }
                }
                Eff::Slow { pct, secs } => self.slow(&c, pct, secs),
                Eff::Delay(secs) => {
                    if !missed {
                        self.delay(&c, secs);
                    }
                }
                Eff::Grow(n) => {
                    let g = mul_p(mul_p(n, c.power), if c.in_line { ONE } else { GROW_OFFLINE_P });
                    self.f[fi].f.growth.push(rdiv(g, 10_000) * 10_000, 0);
                }
                Eff::Charge { mult, hits } => {
                    let f = &mut self.f[fi].f;
                    if mult >= f.charge {
                        f.charge = mult;
                        f.charge_hits = max(1, hits);
                    }
                }
                Eff::Thorns { n, perm, heal } => {
                    let v = max(1, rdiv(n * c.power, ONE * ONE));
                    let until = if perm {
                        PERM
                    } else {
                        self.t + if self.f[fi].f.hero == H_THORNGUARD { THORNGUARD_THORNS_SECS * TPS } else { THORNS_TICKS }
                    };
                    self.push_thorns(fi, v, until);
                    if heal >= 0 {
                        let f = &mut self.f[fi].f;
                        f.thorns_heal = min(f.thorns_heal, heal);
                    }
                }
                Eff::Steadfast { keep, ignore_freeze } => {
                    let f = &mut self.f[fi].f;
                    f.ctl_keep = min(f.ctl_keep, keep);
                    if ignore_freeze {
                        f.ignore_freeze = true;
                    }
                    if f.frozen > 0 {
                        f.frozen = max(1, mul_p(f.frozen, keep));
                    }
                }
                Eff::Cleanse { n, dot, line_all } => {
                    removed = self.cleanse(fi, if line_all && c.in_line { 99 } else { n }, dot);
                }
                Eff::Dispel { n, shield, steal: _ } => {
                    removed = self.dispel(n, shield);
                }
                Eff::Leech(p) => {
                    let f = &mut self.f[fi].f;
                    f.leech_next = max(f.leech_next, p);
                }
                Eff::Dodge(n) => {
                    if c.power >= DODGE_MIN_POWER_P {
                        self.add_dodge(fi, max(1, mul_p(n, min(ONE, c.power))));
                    }
                }
                Eff::Haste { pct, secs } => self.add_haste(fi, mul_p(pct, min(ONE, c.power)), secs),
                Eff::Wound { pct, secs } => self.add_wound(M, pct, mul_p(secs, c.ctl)),
            }
        }
    }

    #[inline(always)]
    fn fire_one(&mut self, fi: usize, q: Fire, next: &mut [Fire; 8]) -> usize {
        prof!(self, 13, self.fire_one_in(fi, q, next))
    }
    fn fire_one_in(&mut self, fi: usize, q: Fire, next: &mut [Fire; 8]) -> usize {
        let bi = q.bi as usize;
        let t = self.t;
        let first_cast = self.f[fi].f.blocks[bi].fired == 0 && self.f[fi].f.has(RL_WHETSTONE);
        {
            let f = &mut self.f[fi].f;
            if let Some(from) = q.from {
                let by_engine = node(f.blocks[from as usize].id, f.blocks[from as usize].v).engine.is_some();
                let b = &mut f.blocks[bi];
                b.trig_at = t + min(TRIGGER_GAP_MAX, max(if by_engine { ENGINE_GAP } else { TRIGGER_GAP }, b.cd));
                if q.restart {
                    b.prog = 0;
                }
            }
            f.blocks[bi].fired += 1;
            f.last_fire = t;
            if f.blocks[bi].line_cast {
                f.line_casts += 1;
            }
        }
        // the fields of the block this cast reads, as they are before it (not the whole block: copies cost compute)
        let blk = {
            let b = &self.f[fi].f.blocks[bi];
            BlkSnap { id: b.id, v: b.v, mark: b.mark, star: b.star, power: b.power, dmg: b.dmg, shield_on_fire: b.shield_on_fire, triggers: b.triggers, ntrig: b.ntrig, adj: b.adj, nadj: b.nadj }
        };
        let line = SKILLS[blk.id as usize].line;
        let power = mul_all(&[blk.power, q.mult, if first_cast { ONE + R_WHETSTONE_P } else { ONE }]);
        let dealt_before = self.f[fi].f.dealt_total;
        self.run_skill(fi, bi, power, mul_p(blk.dmg, q.mult));
        if blk.shield_on_fire > 0 && self.f[fi].f.hp > 0 {
            self.give_shield(fi, max(1, mul_p(blk.shield_on_fire, q.mult)), true, true);
        }
        if blk.mark == MARK_ECHO && self.f[M].f.hp > 0 && self.f[fi].f.hp > 0 {
            self.run_skill(fi, bi, rdiv(power, 2), mul_p(blk.dmg, rdiv(q.mult, 2)));
        }
        if blk.mark == MARK_BURN && self.f[M].f.hp > 0 && q.from.is_none() {
            self.add_burn(M, 1 + TOWER_DAY as i64 / 3, 4 * ONE, fi);
        }
        if blk.star >= 3 && lv_of(blk.v) >= 3 && self.f[M].f.hp > 0 && self.f[fi].f.hp > 0 {
            let extra = ((self.f[fi].f.dealt_total - dealt_before) * STAR_ECHO_P) / ONE;
            if extra > 0 {
                self.deal(M, extra, ONE, Kind::Hit, fi, line);
            }
        }
        let tm = if q.depth >= 1 { mul_p(q.mult, CHAIN_DECAY_P) } else { q.mult };
        let mut nn = 0;
        for &tb in &blk.triggers[..blk.ntrig as usize] {
            next[nn] = Fire { bi: tb, depth: q.depth + 1, from: Some(q.bi), mult: tm, restart: false };
            nn += 1;
        }
        if let Some(en) = node(blk.id, blk.v).engine {
            let ep = mul_all(&[en.power, blk.power, min(ONE, q.mult)]);
            let nadj = blk.nadj as usize;
            if en.kind == EngineKind::Gear && nadj > 0 {
                let k = min(en.n as i64, nadj as i64) as usize;
                for _ in 0..k {
                    let b = &mut self.f[fi].f.blocks[bi];
                    let target = blk.adj[(b.rr % nadj as i64) as usize];
                    b.rr += 1;
                    next[nn] = Fire { bi: target, depth: q.depth + 1, from: Some(q.bi), mult: ep, restart: false };
                    nn += 1;
                }
            } else if en.kind == EngineKind::Overclock {
                for &a in &blk.adj[..nadj] {
                    next[nn] = Fire { bi: a, depth: q.depth + 1, from: Some(q.bi), mult: ep, restart: !en.keep };
                    nn += 1;
                }
            }
        }
        nn
    }
    fn fire(&mut self, fi: usize, start: usize) {
        let mut seen: u16 = 1 << start;
        let mut queue = [Fire::default(); 16];
        let (mut head, mut tail) = (0usize, 1usize);
        queue[0] = Fire { bi: start as u8, depth: 0, from: None, mult: ONE, restart: false };
        while head < tail {
            let q = queue[head];
            head += 1;
            if self.f[fi].f.hp <= 0 || self.f[M].f.hp <= 0 {
                return;
            }
            let mut next = [Fire::default(); 8];
            let nn = self.fire_one(fi, q, &mut next);
            if q.depth >= MAX_CHAIN {
                continue;
            }
            for n in &next[..nn] {
                let b = n.bi as usize;
                if seen & (1 << b) != 0 || self.t < self.f[fi].f.blocks[b].trig_at {
                    continue;
                }
                seen |= 1 << b;
                queue[tail] = *n;
                tail += 1;
            }
        }
    }
    fn react_all(&mut self, fi: usize) {
        while self.f[fi].f.npending > 0 {
            let f = &mut self.f[fi].f;
            let bi = f.pending[0] as usize;
            f.pending.copy_within(1..f.npending, 0);
            f.npending -= 1;
            if self.f[fi].f.hp <= 0 || self.f[M].f.hp <= 0 || self.t < self.f[fi].f.blocks[bi].react_at {
                continue;
            }
            let t = self.t;
            let b = &mut self.f[fi].f.blocks[bi];
            b.react_at = t + b.cd;
            b.prog = 0;
            self.fire(fi, bi);
        }
    }
    /// shake-off and the freeze countdown; whether the fighter is frozen this tick
    fn control_tick(&mut self, i: usize) -> bool {
        let sh = self.shaking(i);
        let t = self.t;
        let f = &mut self.f[i].f;
        if sh && (f.frozen > 0 || f.slow_t > 0) {
            f.frozen = 0;
            f.slow_t = 0;
            f.slow_p = 0;
        }
        let frozen = f.frozen > 0;
        if frozen {
            f.frozen -= 1;
            if f.frozen == 0 {
                f.immune_until = t + CTL_IMMUNE;
            }
        }
        frozen
    }
    fn rate_of(&self, i: usize) -> i64 {
        let f = &self.f[i].f;
        mul_p(if f.slow_t > 0 { ONE - f.slow_p } else { ONE }, if f.haste_t > 0 { ONE + f.haste_p } else { ONE })
    }
    fn act(&mut self, fi: usize) {
        if self.f[fi].f.hp <= 0 || self.f[fi].f.nb == 0 {
            return;
        }
        let frozen = self.control_tick(fi);
        let rate = self.rate_of(fi);
        let f = &mut self.f[fi].f;
        let mut ready = [0u8; MAX_SKILLS];
        let mut nr = 0;
        for bi in 0..f.nb {
            let b = &mut f.blocks[bi];
            if frozen && b.mark != MARK_STEADFAST {
                continue;
            }
            b.prog += rate;
            if b.prog >= b.cd * ONE {
                b.prog -= b.cd * ONE;
                ready[nr] = bi as u8;
                nr += 1;
            }
        }
        for &bi in &ready[..nr] {
            self.fire(fi, bi as usize);
        }
    }

    // ---------------- the monster ----------------
    /// a direct monster hit on a hero (dodge, shield guard, thorns back, thornguard's poison thorns)
    #[inline(always)]
    fn monster_hit(&mut self, x: usize, dmg: i64) {
        prof!(self, 10, self.monster_hit_in(x, dmg))
    }
    fn monster_hit_in(&mut self, x: usize, mut dmg: i64) {
        if self.f[x].f.hp <= 0 || self.f[M].f.hp <= 0 {
            return;
        }
        if self.f[x].f.dodge > 0 {
            let tf = &mut self.f[x];
            tf.f.dodge -= 1;
            tf.f.dodges += 1;
            if tf.f.hero == H_DUELIST {
                // onDodge: counter ready, shed the strongest poison
                tf.f.f_counter = 1;
                if tf.poisons.len > 0 {
                    let mut k = 0;
                    for i in 0..tf.poisons.len {
                        if tf.poisons.v[i] > tf.poisons.v[k] {
                            k = i;
                        }
                    }
                    tf.poisons.remove(k);
                }
            }
            if tf.f.has(RL_COUNTERSTEP) {
                tf.f.f_counter = 1;
            }
            let graze = mul_p(dmg, DODGE_GRAZE_P);
            if graze > 0 {
                self.deal(x, graze, ONE, Kind::Hit, M, LINE_NONE);
            }
            return;
        }
        self.f[x].f.hits_taken += 1;
        if self.f[x].f.shield > 0 {
            dmg = max(1, mul_p(dmg, ONE - SHIELD_GUARD_P));
        }
        self.deal(x, dmg, ONE, Kind::Hit, M, LINE_NONE);
        let th = min(self.f[x].f.thorns.sum(), ceil_div(dmg * 3, 4));
        if th > 0 {
            let l = self.line_of(x);
            self.deal(M, th, ONE, Kind::Thorns, x, l);
        }
        if self.f[x].f.ult_until > self.t {
            for _ in 0..2 {
                self.add_poison(M, 1, 4 * ONE, x);
            }
        }
    }
    fn do_move(&mut self, e: &MoveFx, times: i64) {
        if self.f[M].f.hp <= 0 {
            return;
        }
        let (st, ns) = self.standing();
        let mut live = [0usize; 3];
        let nl = match e.target {
            0 | 1 => {
                if ns > 0 {
                    live[0] = if e.target == 0 { st[0] } else { st[ns - 1] };
                    1
                } else {
                    0
                }
            }
            _ => {
                live[..ns].copy_from_slice(&st[..ns]);
                ns
            }
        };
        self.f[M].f.last_fire = self.t;
        let aoe = e.target == 2;
        for &x in &live[..nl] {
            if self.f[M].f.hp <= 0 {
                return;
            }
            if e.hit != 0 {
                let one = max(1, mul_p(mul_p(self.m_base, e.hit), if aoe { AOE_SHARE } else { ONE }));
                let mut i = 0;
                while i < times && self.f[x].f.hp > 0 && self.f[M].f.hp > 0 {
                    self.monster_hit(x, one);
                    i += 1;
                }
            }
            if self.f[M].f.hp <= 0 {
                return;
            }
            if e.burn.0 != 0 && self.f[x].f.hp > 0 {
                self.add_burn(x, max(1, mul_p(self.m_base, e.burn.0)), e.burn.1, M);
            }
            if e.poison.0 != 0 && self.f[x].f.hp > 0 {
                self.add_poison(x, max(1, mul_p(self.m_base, e.poison.0)), e.poison.1, M);
            }
            if e.freeze != 0 && self.f[x].f.hp > 0 {
                self.land_freeze(x, e.freeze * TPS, LINE_NONE, NO_BY);
            }
            if e.slow.0 != 0 && self.f[x].f.hp > 0 {
                self.land_slow(x, e.slow.0, e.slow.1);
            }
        }
        if self.f[M].f.hp <= 0 {
            return;
        }
        if e.shield != 0 {
            let n = max(1, mul_p(self.f[M].f.max_hp, e.shield));
            self.give_shield(M, n, true, false);
        }
        if e.heal != 0 {
            let x = &self.f[M].f;
            let h = min(self.heal_cut(M, max(1, mul_p(x.max_hp, e.heal))), x.max_hp - x.hp);
            if h > 0 {
                self.f[M].f.hp += h;
                self.foe_healed += h;
            }
        }
        if e.thorns.0 != 0 {
            let v = max(1, mul_p(self.m_base, e.thorns.0));
            let until = self.t + rdiv(e.thorns.1 * TPS, ONE);
            self.push_thorns(M, v, until);
        }
        if e.add_move >= 0 {
            self.moves[e.add_move as usize].times += e.add_n;
        }
    }
    fn monster_act(&mut self) {
        if self.f[M].f.hp <= 0 {
            return;
        }
        let frozen = self.control_tick(M);
        if frozen || self.stagger_t > 0 {
            return;
        }
        let rate = self.rate_of(M);
        let d = self.def();
        for k in 0..self.nults {
            let u = &d.ults[k];
            if !u.timed {
                continue;
            }
            if self.ults[k].wind > 0 {
                self.ults[k].wind -= 1;
                if self.ults[k].wind == 0 {
                    self.do_move(&u.fx, u.times);
                }
                continue;
            }
            let s = &mut self.ults[k];
            s.prog += rate;
            if s.prog >= s.cd * ONE {
                s.prog = 0;
                s.wind = max(1, rdiv(u.windup_p * TPS, ONE));
            }
        }
        if self.ults[..self.nults].iter().any(|u| u.wind > 0) {
            return;
        }
        for k in 0..self.nmoves {
            let s = &mut self.moves[k];
            s.prog += rate;
            if s.prog >= s.cd * ONE {
                s.prog -= s.cd * ONE;
                let times = s.times;
                self.do_move(&d.moves[k].fx, times);
                if self.standing().1 == 0 {
                    return;
                }
            }
        }
    }
    /// HP ultimates: once per threshold, at once, staggered or not
    fn monster_hp_ults(&mut self) {
        if self.f[M].f.hp <= 0 {
            return;
        }
        let d = self.def();
        for k in 0..self.nults {
            let u = &d.ults[k];
            if u.timed {
                continue;
            }
            while self.ults[k].done < u.nat && self.f[M].f.hp * ONE <= u.at[self.ults[k].done] * self.f[M].f.max_hp {
                self.ults[k].done += 1;
                self.hp_ults_left -= 1;
                self.do_move(&u.fx, u.times);
            }
        }
    }

    fn apply_start(&mut self, i: usize, s: &Start) {
        let x = &mut self.f[i];
        x.f.max_hp = max(1, mul_p(x.f.max_hp, s.hp_p));
        x.f.hp = match s.hp {
            Some(h) => max(1, min(x.f.max_hp, h)),
            None => x.f.max_hp,
        };
        x.atk_p = s.atk_p;
        x.take_p = s.take_p;
        x.regen_p = s.regen_p;
        x.f.shield += s.shield;
        if s.dodge != 0 {
            self.add_dodge(i, s.dodge);
        }
        let x = &mut self.f[i].f;
        if s.haste_p != 0 && s.haste_t != 0 {
            x.haste_p = s.haste_p;
            x.haste_t = s.haste_t;
        }
        if s.top_p != 0 && x.nb > 0 {
            let top = &mut x.blocks[0];
            top.prog = max(top.prog, mul_p(top.cd, s.top_p) * ONE);
        }
    }

    fn digest(&self, row: &mut alloc::vec::Vec<i64>) {
        row.clear();
        row.push(self.t);
        let mut all = [0usize; 4];
        let mut na = 0;
        for i in 0..self.nh {
            all[na] = i;
            na += 1;
        }
        all[na] = M;
        na += 1;
        for &i in &all[..na] {
            let x = &self.f[i];
            let f = &x.f;
            row.extend_from_slice(&[
                f.hp, f.shield, f.frozen, f.frozen_total, f.slow_t, f.slow_p, f.slow_total, f.charge, f.charge_hits,
                f.growth.sum(), f.growth.len as i64, f.thorns.sum(), f.thorns.len as i64,
                x.burns.sum(), x.burns.len as i64, x.burns.left(), x.poisons.sum(), x.poisons.len as i64, x.poisons.left(),
                f.dodge, f.dodges, f.dealt_total, f.haste_p, f.haste_t, f.wound_p, f.wound_t, f.ult_done as i64,
                f.shield_got, f.hits_taken, f.line_casts, f.ctl_landed, f.big_hit, f.ult_until, f.freeze_n, f.delay_n, f.ctl_keep,
                f.ignore_freeze as i64, f.leech_next, f.thorns_heal, f.immune_until, f.last_fire,
                f.f_hits, f.f_counter, f.f_hits_taken, f.f_raged, x.heal_p, f.max_hp,
            ]);
            for b in &f.blocks[..f.nb] {
                row.extend_from_slice(&[b.prog, b.cd, b.trig_at, b.react_at, b.rr, b.fired]);
            }
        }
        row.extend_from_slice(&[self.bar, self.bar_max, self.last_fill, self.stagger_t, self.breaks, self.hearts, self.nraised as i64, self.foe_healed, self.foe_dodged]);
        for m in &self.moves[..self.nmoves] {
            row.extend_from_slice(&[m.prog, m.times]);
        }
        for u in &self.ults[..self.nults] {
            row.extend_from_slice(&[u.prog, u.wind, u.done as i64]);
        }
    }
}

/// One Tower fight (towerFight.ts), start to end. `probe` sees the digest row after every tick (tests); pass `None` on
/// chain. The same as fight_init + fight_step (no limit) + fight_out: a fight run in chunks gives the same result.
pub fn tower_fight(input: &FightIn, probe: Option<&mut dyn TProbe>) -> FightOut {
    let mut s = new_sim();
    fight_init(&mut s, input);
    fight_step(&mut s, 0, &mut || false, probe);
    fight_out(&s)
}

/// a zeroed fight state on the heap (≈ TSIM_SIZE bytes; the SBF heap is 32 KB)
pub fn new_sim() -> Box<TSim> {
    unsafe {
        let layout = core::alloc::Layout::new::<TSim>();
        let p = alloc::alloc::alloc_zeroed(layout) as *mut TSim;
        assert!(!p.is_null());
        Box::from_raw(p)
    }
}

/// The whole state of a fight in progress: plain integers / bools / fixed arrays (no pointer, no heap), valid when
/// zeroed, so it can live in account data between transactions (`sim_in`).
pub const TSIM_SIZE: usize = core::mem::size_of::<TSim>();
const _: () = assert!(core::mem::align_of::<TSim>() <= 8);

/// The fight state stored in `b` (from a previous fight_init / fight_step, or zeroed). `b` must be TSIM_SIZE bytes,
/// 8-aligned, and written only by this engine (an account only the program writes).
pub fn sim_in(b: &mut [u8]) -> &mut TSim {
    assert!(b.len() == TSIM_SIZE && (b.as_ptr() as usize) % core::mem::align_of::<TSim>() == 0, "tower: fight state");
    unsafe { &mut *(b.as_mut_ptr() as *mut TSim) }
}

/// fin: the fight is still running / how it ended
pub const FIN_RUNNING: u8 = 0;
pub const FIN_CLEAR: u8 = 1;
pub const FIN_WIPE: u8 = 2;
pub const FIN_TIME: u8 = 3;

impl TSim {
    /// how the fight ended (FIN_*), FIN_RUNNING while it runs
    pub fn fin(&self) -> u8 {
        self.fin
    }
    /// ticks played so far
    pub fn ticks(&self) -> i64 {
        min(self.rt - 1, MAX_TICKS)
    }
}

/// Set a fight up in `s` (any previous content is cleared): everything before the first tick.
pub fn fight_init(s: &mut TSim, input: &FightIn) {
    assert!(input.nh >= 1 && input.nh <= 3 && input.monster < MONSTERS.len(), "tower: bad fight");
    let day = TOWER_DAY;
    unsafe { core::ptr::write_bytes(s as *mut TSim, 0, 1) };
    s.nh = input.nh;
    s.def = input.monster;
    s.f_cap = FREEZE_CAP[day];
    s.s_cap = rdiv(s.f_cap * 7, 4);
    s.base = TOWER_BASE;
    s.m_base = mul_p(TOWER_BASE, MONSTER_ATK);
    for i in 0..4 {
        let x = &mut s.f[i];
        x.atk_p = ONE;
        x.take_p = [ONE; 6];
        x.heal_p = ONE;
    }
    for i in 0..input.nh {
        init_fighter(&mut s.f[i].f, &input.heroes[i].build, day, crate::data::ULT_LV2_LV3); // the Tower plays Classic builds
    }
    // the monster: a fighter with no skills (makeFighter of an unknown hero)
    {
        let d = &MONSTERS[input.monster];
        let m = &mut s.f[M].f;
        m.hero = 255;
        m.line = LINE_NONE;
        m.thorns_next = i64::MAX;
        m.charge = ONE;
        m.ctl_keep = ONE;
        m.thorns_heal = THORNS_HEAL_P;
        m.dodge_cap = DODGE_CAP + 3;
        m.max_hp = max(1, mul_p(mul_p(TOWER_BASE, d.hp_p), MONSTER_HP));
        m.hp = m.max_hp;
        s.nmoves = d.moves.len();
        s.nults = d.ults.len();
        for (k, mv) in d.moves.iter().enumerate() {
            let cd = max(1, rdiv(mv.cd_p * TPS, ONE));
            let first = if mv.first_p >= 0 { max(1, rdiv(mv.first_p * TPS, ONE)) } else { cd };
            s.moves[k] = MoveState { cd, prog: (cd - min(cd, first)) * ONE, times: mv.times };
        }
        for (k, u) in d.ults.iter().enumerate() {
            s.ults[k] = UltState { cd: max(1, rdiv(u.cd_p * TPS, ONE)), prog: 0, wind: 0, done: 0 };
            if !u.timed {
                s.hp_ults_left += u.nat;
            }
        }
        s.bar_max = max(1, mul_p(s.f[M].f.max_hp, BAR_SHARE[d.kind as usize]));
    }
    for i in 0..input.nh {
        let g = input.heroes[i].gear;
        s.gear[i] = GearNow { foe: if MONSTERS[input.monster].kind != 0 { g.boss } else { g.normal }, stagger: g.stagger, front: g.front, low: g.low, bar: g.bar };
    }
    for i in 0..input.nh {
        if s.f[i].f.ult_lv > 0 && !s.f[i].f.ult_done {
            s.ult_armed |= 1 << i;
        }
    }
    s.hearts = input.hearts;
    s.seals = input.seals;
    s.nseals = input.nseals;
    // start
    for i in 0..input.nh {
        let st = input.heroes[i].start;
        s.apply_start(i, &st);
        if input.heroes[i].down {
            s.f[i].f.hp = 0;
        }
    }
    let foe = input.foe;
    s.apply_start(M, &foe);
    let dd = MONSTERS[input.monster].dodge;
    if dd != 0 {
        s.add_dodge(M, dd);
    }
    for i in 0..input.nh {
        let f = &mut s.f[i].f;
        for bi in 0..f.nb {
            let st = node(f.blocks[bi].id, f.blocks[bi].v).steadfast;
            f.ctl_keep = min(f.ctl_keep, st);
        }
    }
    for i in 0..input.nh {
        if s.f[i].f.hp > 0 && s.f[i].f.hero == H_DUELIST {
            s.add_dodge(i, 1);
        }
    }
    let mut rng = Rng::new(input.seed);
    s.first = rng.int(2) as i64;
    s.f_start = if input.fatigue_at > 0 { input.fatigue_at } else { TOWER_FATIGUE };
    s.f_step = max(1, ceil_div(TOWER_BASE, 30));
    s.rt = 1;
    s.fin = FIN_RUNNING;
}

/// Play the fight on from where it stands until it ends (true) or a chunk ends (false): after `max_ticks` ticks
/// (0 = no limit) or when `stop()` says so (asked before every tick but the chunk's first, so a chunk always moves the
/// fight on). Stopping only ever falls between two ticks, so how a fight is cut up never changes it.
pub fn fight_step(s: &mut TSim, max_ticks: u32, stop: &mut dyn FnMut() -> bool, mut probe: Option<&mut dyn TProbe>) -> bool {
    if s.fin != FIN_RUNNING {
        return true;
    }
    #[cfg(feature = "cuprof")]
    let rows = {
        s.clock = probe.as_ref().and_then(|p| p.clock());
        s.pon = true;
        for _ in 0..16 {
            let c0 = s.clk();
            s.prof_add(20, c0);
        }
        s.clock.is_none()
    };
    #[cfg(not(feature = "cuprof"))]
    let rows = true;
    let (first, f_start, f_step) = (s.first, s.f_start, s.f_step);
    let mut row = alloc::vec::Vec::new();
    let nh = s.nh;
    let mut t = s.rt;
    let mut ran: u32 = 0;
    loop {
        if t > MAX_TICKS {
            s.fin = FIN_TIME;
            break;
        }
        if ran > 0 && ((max_ticks > 0 && ran >= max_ticks) || stop()) {
            s.rt = t;
            return false;
        }
        s.t = t;
        #[cfg(feature = "cuprof")]
        {
            // 2 ticks in PROF_EVERY, spread over every residue of TPS (casts land on round ticks)
            s.pon = !PROF_TICK || (t * 7919) % PROF_EVERY < 2;
        }
        let mut order = [0usize; 4];
        let mut no = 0;
        if (t + first) % 2 != 0 {
            order[no] = M;
            no += 1;
        }
        for i in 0..nh {
            order[no] = i;
            no += 1;
        }
        if (t + first) % 2 == 0 {
            order[no] = M;
            no += 1;
        }
        for &w in &order[..no] {
            if w == M {
                prof_t!(s, 1, s.monster_act());
            } else {
                prof_t!(s, 0, s.act(w));
            }
            for g in 0..nh {
                prof_t!(s, 2, s.react_all(g));
            }
            prof_t!(s, 3, s.ult_check());
        }
        #[cfg(feature = "cuprof")]
        let c4 = if PROF_TICK { s.clk() } else { 0 };
        let dr_tick = t % FREEZE_DR_DECAY == 0;
        for k in 0..no {
            let f = &mut s.f[order_all(k, nh)].f;
            if f.slow_t > 0 {
                f.slow_t -= 1;
                f.slow_total += 1;
            }
            if f.haste_t > 0 {
                f.haste_t -= 1;
            }
            if f.wound_t > 0 {
                f.wound_t -= 1;
            }
            if dr_tick && f.freeze_n > 0 {
                f.freeze_n -= 1;
            }
            if dr_tick && f.delay_n > 0 {
                f.delay_n -= 1;
            }
            if f.thorns_next <= t {
                let mut j = 0;
                while j < f.thorns.len {
                    if f.thorns.until[j] as i64 <= t {
                        f.thorns.remove(j);
                    } else {
                        j += 1;
                    }
                }
                f.thorns_next = f.thorns.min_until();
            }
        }
        #[cfg(feature = "cuprof")]
        if PROF_TICK { s.prof_add(4, c4) };
        if s.stagger_t > 0 {
            s.stagger_t -= 1;
            if s.stagger_t == 0 {
                s.last_fill = t;
            }
        }
        #[cfg(feature = "cuprof")]
        let c5 = if PROF_TICK { s.clk() } else { 0 };
        if t % TPS == 0 {
            let sec = t / TPS;
            for i in 0..nh {
                if s.f[i].f.hp <= 0 {
                    continue;
                }
                let hero = s.f[i].f.hero;
                if hero == H_DUELIST && DUELIST_REGEN > 0 && sec > 0 && sec % DUELIST_REGEN == 0 {
                    s.add_dodge(i, 1);
                } else if hero == H_SAGE && SAGE_GROW > 0 && sec > 0 && sec % SAGE_GROW == 0 {
                    s.f[i].f.growth.push(ONE, 0);
                }
            }
            #[cfg(feature = "cuprof")]
            let c7 = if PROF_TICK { s.clk() } else { 0 };
            for k in 0..no {
                let i = order_all(k, nh);
                if s.f[i].regen_p == 0 || s.f[i].f.hp <= 0 {
                    continue;
                }
                let raw = mul_p(s.f[i].f.max_hp, s.f[i].regen_p);
                let h = min(max(0, s.heal_cut(i, raw)), s.f[i].f.max_hp - s.f[i].f.hp);
                if h > 0 {
                    s.f[i].f.hp += h;
                    if i == M {
                        s.foe_healed += h;
                    }
                }
                s.share_heal(i, raw);
            }
            #[cfg(feature = "cuprof")]
            if PROF_TICK { s.prof_add(7, c7) };
            for i in 0..nh {
                if s.f[i].f.hp > 0 && s.f[i].f.has(RL_OLDROOTS) && sec % R_OLDROOTS == 0 {
                    s.f[i].f.growth.push(ONE, 0);
                }
            }
            #[cfg(feature = "cuprof")]
            let c6 = if PROF_TICK { s.clk() } else { 0 };
            // DoTs: each stack hurts from the one who applied it
            for k in 0..no {
                let i = order_all(k, nh);
                for kind in [Kind::Burn, Kind::Poison] {
                    let is_burn = kind == Kind::Burn;
                    let list = if is_burn { &s.f[i].burns } else { &s.f[i].poisons };
                    if list.len == 0 || s.f[i].f.hp <= 0 {
                        continue;
                    }
                    let owners = list.owners();
                    for w in 0..4usize {
                        if owners & (1 << w) == 0 {
                            continue;
                        }
                        let list = if is_burn { &s.f[i].burns } else { &s.f[i].poisons };
                        let d = list.own[w];
                        if is_burn {
                            let melt = if s.f[w].f.has(RL_MELTDOWN) { R_MELTDOWN_P } else { ONE };
                            let f = &mut s.f[i].f;
                            f.shield -= min(f.shield, mul_p(mul_p(d, BURN_SCORCH_P), melt));
                        }
                        s.deal(i, d, 0, kind, w, if is_burn { L_BURN } else { L_POISON });
                    }
                    if is_burn { s.f[i].burns.tick_down() } else { s.f[i].poisons.tick_down() }
                }
            }
            #[cfg(feature = "cuprof")]
            if PROF_TICK { s.prof_add(6, c6) };
            if s.stagger_t == 0 && s.bar > 0 && t - s.last_fill >= BAR_IDLE {
                s.bar = max(0, s.bar - mul_p(s.bar_max, BAR_DRAIN));
            }
            prof_t!(s, 3, s.ult_check());
        }
        #[cfg(feature = "cuprof")]
        if PROF_TICK { s.prof_add(5, c5) };
        #[cfg(feature = "cuprof")]
        let c14 = if PROF_TICK { s.clk() } else { 0 };
        if t >= f_start && (t - f_start) % TPS == 0 {
            let n = ((t - f_start) / TPS + 1) * f_step;
            s.fatigue = true;
            for i in 0..nh {
                s.deal(i, n, 0, Kind::Fatigue, NO_BY, LINE_NONE);
            }
            s.deal(M, n * FATIGUE_MONSTER, 0, Kind::Fatigue, NO_BY, LINE_NONE);
        }
        #[cfg(feature = "cuprof")]
        if PROF_TICK { s.prof_add(14, c14) };
        #[cfg(feature = "cuprof")]
        let c15 = if PROF_TICK { s.clk() } else { 0 };
        if s.f[M].f.hp <= 0 {
            s.fin = FIN_CLEAR;
            if let Some(p) = probe.as_mut().filter(|_| rows) {
                s.digest(&mut row);
                p.row(&row);
            }
            break;
        }
        if s.standing().1 == 0 && s.hearts > 0 {
            // the hero with the most max HP stands up (the earliest slot on a tie)
            let mut up = 0;
            for i in 1..nh {
                if s.f[i].f.max_hp > s.f[up].f.max_hp {
                    up = i;
                }
            }
            let x = &mut s.f[up];
            x.f.hp = max(1, mul_p(x.f.max_hp, HEART_HP));
            x.burns.clear();
            x.poisons.clear();
            x.f.frozen = 0;
            s.hearts -= 1;
            let k = s.nraised;
            s.raised[k] = up as u8;
            s.nraised += 1;
        }
        if s.standing().1 == 0 {
            s.fin = FIN_WIPE;
            if let Some(p) = probe.as_mut().filter(|_| rows) {
                s.digest(&mut row);
                p.row(&row);
            }
            break;
        }
        if let Some(p) = probe.as_mut().filter(|_| rows) {
            s.digest(&mut row);
            p.row(&row);
        }
        #[cfg(feature = "cuprof")]
        if PROF_TICK { s.prof_add(15, c15) };
        t += 1;
        ran += 1;
    }
    // rt = the tick after the last one played (ticks() = rt - 1, capped at MAX_TICKS as the TS clamps it)
    s.rt = if s.fin == FIN_TIME { t } else { t + 1 };
    #[cfg(feature = "cuprof")]
    if let Some(p) = probe.as_mut() {
        p.prof(&s.prof, &s.pcnt);
    }
    true
}

/// The result of a finished fight (fight_step returned true).
pub fn fight_out(s: &TSim) -> FightOut {
    assert!(s.fin != FIN_RUNNING, "tower: the fight is still running");
    let nh = s.nh;
    let end = match s.fin {
        FIN_CLEAR => End::Clear,
        FIN_WIPE => End::Wipe,
        _ => End::Time,
    };
    let mut out = FightOut {
        end,
        ticks: s.ticks(),
        hp: [0; 3],
        max_hp: [0; 3],
        foe_hp: max(0, s.f[M].f.hp),
        foe_max: s.f[M].f.max_hp,
        breaks: s.breaks,
        raised: s.raised,
        nraised: s.nraised,
        seals_fired: s.seals_fired.map(|x| x as i64),
        dealt: s.dealt,
        foe_healed: s.foe_healed,
        foe_dodged: s.foe_dodged,
        fatigue: s.fatigue,
    };
    for i in 0..nh {
        out.hp[i] = max(0, s.f[i].f.hp);
        out.max_hp[i] = s.f[i].f.max_hp;
    }
    out
}

/// ALL order (heroes, then the monster): k-th fighter
#[inline(always)]
fn order_all(k: usize, nh: usize) -> usize {
    if k < nh { k } else { M }
}
