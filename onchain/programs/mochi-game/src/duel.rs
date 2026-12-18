//! Moon Duel on chain (server: src/server/routes/duel.ts): one short fight between saved builds, outside the Arena.
//!
//! - My saved builds are my ghosts in my pool shard (`finish_run` saves each finished run's build of every day; the
//!   pick list is each run's last day, as on the server).
//! - The other side: another player's ghost of the same rules that reached that run day (the Arena's pool; no
//!   rating on chain, so any of them, another hero first when there is one), else a bot of that day.
//! - A rematch (`kind` DUEL_KIND_REMATCH): a lost defense result of mine (Pool.def), once, against the attacker's
//!   ghost of that run (saved by the same `finish_run` that wrote the result), while it is still in the pool. My side
//!   is my ghost of the same rules nearest that day (the same hero first).
//! - The first duel of a game day is counted: DUEL_WIN_WOOD or DUEL_LOSS_WOOD into the town (no cap, like the
//!   server) and a day on the streak (Profile). Later duels and rematches are practice: nothing paid, at most
//!   DUEL_PRACTICE_PER_DAY a day.
//! - The seed: H(season secret, owner, duel_no). The season secret is private in the TEE (no member may read it) and
//!   fixed for the season, so a player can neither read the seed before the duel nor try other slots for it.
//!
//! Outside the Arena (arena equality): it reads ghosts, writes only the duel record, the town's wood, the rematch
//! mark and the Player's last-duel replay. It moves no run, no ticket, no stardust, no board row.
use crate::*;
use mochi_engine::combat::{simulate_rules, NoProbe};

pub const DUEL_WIN_WOOD: i64 = 12;
pub const DUEL_LOSS_WOOD: i64 = 5;
pub const DUEL_PRACTICE_PER_DAY: u8 = 30;
pub const DUEL_KIND_BUILD: u8 = 0;
pub const DUEL_KIND_REMATCH: u8 = 1;
pub const DUEL_COUNTED: u8 = 1;
pub const DUEL_REMATCH: u8 = 2;
pub const DUEL_SPRINT: u8 = 4;
/// today's counted duel was won (kept through the day's practice duels: the town row says how the counted one went)
pub const DUEL_DAY_WON: u8 = 8;

const fn sprint_of(rules: u8) -> bool {
    rules == RULES_SPRINT
}

/// `kind` DUEL_KIND_BUILD: `arg` = my ghost slot (0..MAX_GHOSTS) in my seat; DUEL_KIND_REMATCH: `arg` = the defense
/// result's number (DefEntry.n, low 16 bits)
pub fn do_duel(ctx: Context<Duel>, kind: u8, arg: u16) -> Result<()> {
    season_active(&ctx.accounts.season)?;
    let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
    let mut pool = ctx.accounts.pool.load_mut()?;
    require!(ctx.accounts.season.id == pl.season, GameError::BadAccount);
    check_pool(&pool, pl.season)?;
    require!(pool.shard == pl.shard, GameError::BadAccount);
    let ss = ctx.accounts.season_secret.load()?;
    require!(ss.magic == SSECRET_MAGIC && ss.season == pl.season && ss.set == 1, GameError::BadAccount);
    let mut p = town::profile_mut(&ctx.accounts.profile, &ctx.accounts.owner)?;
    town::check_profile_of(&p, &pl.owner)?;

    let now = town::now_ms()?;
    let today = climb::game_day(now) as u16;
    let me_seat = pl.seat as usize;
    require!(me_seat < pool.used as usize, GameError::BadAccount);
    let rematch = kind == DUEL_KIND_REMATCH;
    require!(kind == DUEL_KIND_BUILD || rematch, GameError::BadArgs);
    let counted = !rematch && u16::from_le_bytes(p.duel_day) != today + 1;
    if pl.duel_pday != today + 1 {
        pl.duel_pday = today + 1;
        pl.duel_prac = 0;
    }
    require!(counted || pl.duel_prac < DUEL_PRACTICE_PER_DAY, GameError::NoRuns);

    // every draw of this duel: H(season secret, owner, duel_no, salt); `salt` tells the draws of one duel apart
    let (secret, owner, dno) = (ss.secret, pl.owner, pl.duel_no);
    let rnd = |salt: u8| u32_of(&hashv(&[&b"mochi-duel"[..], &secret[..], owner.as_ref(), &dno.to_le_bytes()[..], &[salt][..]]).to_bytes());

    // ---- the two sides ----
    let (mine, opp, day, rules, opp_seat): (Build, Build, u8, u8, u8);
    if rematch {
        let d = &pool.def[me_seat];
        require!(arg != 0, GameError::BadArgs);
        let e = d.log.iter().find(|e| e.n == arg).copied().ok_or(GameError::BadStatus)?;
        require!(e.flags & (DEF_WON | DEF_REMATCHED) == 0, GameError::BadStatus);
        // the attacker's ghost must be in this pool: a rematch against another shard's attacker is not offered (its
        // pool is not among this instruction's accounts; the client hides the button)
        let (o_shard, os) = ((e.opp_ref as usize / SEATS) as u16, e.opp_ref as usize % SEATS);
        require!(o_shard == pool.shard, GameError::WrongShard);
        require!(os < pool.used as usize && os != me_seat && pool.owners[os] != pl.owner, GameError::BadStatus);
        let og = ghost_set(&pool, os);
        let k = (0..MAX_GHOSTS).find(|&k| og.refs[k].live == 1 && og.refs[k].run_no == e.opp_run).ok_or(GameError::BadStatus)?;
        rules = if e.flags & DEF_SPRINT != 0 { RULES_SPRINT } else { RULES_CLASSIC };
        day = e.day;
        opp = og.build(k, day);
        // my side: my ghost of those rules nearest the day, the same hero first (routes/duel.ts rematchBuild)
        let mg = ghost_set(&pool, me_seat);
        let rank = |j: usize| {
            let r = &mg.refs[j];
            (r.end_day as i32 - day as i32).unsigned_abs() * 2 + if r.hero == e.hero { 0 } else { 1 }
        };
        let j = (0..MAX_GHOSTS)
            .filter(|&j| mg.refs[j].live == 1 && (mg.refs[j].rules == RULES_SPRINT) == sprint_of(rules))
            .min_by_key(|&j| (rank(j), u32::MAX - mg.refs[j].run_no))
            .ok_or(GameError::BadStatus)?;
        mine = mg.build(j, core::cmp::min(day, mg.refs[j].end_day));
        opp_seat = os as u8 + 1;
        pool.def[me_seat].log[(e.n as usize) % DEF_LOG].flags |= DEF_REMATCHED;
    } else {
        let mg = ghost_set(&pool, me_seat);
        let k = arg as usize;
        require!(k < MAX_GHOSTS && mg.refs[k].live == 1, GameError::BadStatus);
        let r = mg.refs[k];
        rules = if r.rules == RULES_SPRINT { RULES_SPRINT } else { RULES_CLASSIC };
        day = r.end_day;
        mine = mg.build(k, day);
        // another player's ghost of these rules that reached this day; another hero than mine first (avoidMirror)
        let mut all: u64 = 0;
        let mut other: u64 = 0;
        for seat in 0..pool.used as usize {
            if seat == me_seat {
                continue;
            }
            let gs = ghost_set(&pool, seat);
            for j in 0..MAX_GHOSTS {
                let g = &gs.refs[j];
                if g.live == 1 && g.end_day >= day && (g.rules == RULES_SPRINT) == sprint_of(rules) {
                    all |= 1 << (seat * MAX_GHOSTS + j);
                    if g.hero != mine.hero {
                        other |= 1 << (seat * MAX_GHOSTS + j);
                    }
                }
            }
        }
        let pick_from = if other != 0 && rnd(1) % 2 == 0 { other } else { all };
        if pick_from != 0 {
            let n = rnd(2) % pick_from.count_ones();
            let bit = (0..64).filter(|i| pick_from & (1u64 << i) != 0).nth(n as usize).unwrap_or(0);
            opp = ghost_set(&pool, bit / MAX_GHOSTS).build(bit % MAX_GHOSTS, day);
            opp_seat = (bit / MAX_GHOSTS + 1) as u8;
        } else {
            let d = (day as usize).clamp(1, BOT_DAYS) - 1;
            let bots = if sprint_of(rules) { &SPRINT_BOT_BUILDS } else { &BOT_BUILDS };
            opp = bots[d][(rnd(3) % BOT_K as u32) as usize];
            opp_seat = 0;
        }
    }

    let seed = rnd(0);
    let sp = sprint_of(rules);
    let o = simulate_rules(&mine, &opp, [sp, sp], seed, day as usize, &mut NoProbe);
    let won = o.winner == 0;

    // ---- on record ----
    let mut wood = 0i64;
    if counted {
        // duel_day holds the day + 1: yesterday's counted duel left exactly `today` there
        let last = u16::from_le_bytes(p.duel_day);
        p.duel_streak = if today > 0 && last == today { p.duel_streak.saturating_add(1) } else { 1 };
        p.duel_day = (today + 1).to_le_bytes();
        wood = if won { DUEL_WIN_WOOD } else { DUEL_LOSS_WOOD };
        let mut f = mochi_engine::farm::Farm::from_bytes(&p.farm);
        f.res[0] += wood;
        p.farm = *f.as_bytes();
    } else {
        pl.duel_prac += 1;
    }
    pl.duel_no = pl.duel_no.wrapping_add(1);
    pl.duel_seed = seed;
    pl.duel_day = day;
    pl.duel_res = (o.winner + 2) as u8;
    let day_won = if counted { if won { DUEL_DAY_WON } else { 0 } } else { pl.duel_flags & DUEL_DAY_WON };
    pl.duel_flags = if counted { DUEL_COUNTED } else { 0 } | if rematch { DUEL_REMATCH } else { 0 } | if sp { DUEL_SPRINT } else { 0 } | day_won;
    pl.duel_paid = wood as u8;
    pl.duel_opp_seat = opp_seat;
    pl.duel_me = build_bytes(&mine);
    pl.duel_opp = build_bytes(&opp);
    Ok(())
}

/// owner or session key, their Player (season), its pool shard, the season secret (the seed), the wallet's Profile
#[derive(Accounts)]
pub struct Duel<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
    #[account(mut)]
    pub pool: AccountLoader<'info, Pool>,
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
    pub season: Account<'info, GameSeason>,
    #[account(seeds = [b"season_secret".as_ref(), &season.id.to_le_bytes()], bump)]
    pub season_secret: AccountLoader<'info, SeasonSecret>,
}
