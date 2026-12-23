//! Moon Duel on chain (server: src/server/routes/duel.ts): one short fight between saved builds, outside the Arena.
//!
//! - My saved builds are my ghosts in my Builds (`finish_run` saves each finished run's build of every day; the
//!   pick list is each run's last day, as on the server).
//! - The other side: another player's ghost of the same rules that reached that run day (no rating on chain, so any of
//!   them, another hero first half of the time), else a bot of that day. Two steps, as a transaction must name its
//!   accounts: `duel_roll` rolls CANDS wallets from the index for one of my builds, `duel` picks among their ghosts.
//!   The roll is fixed by the duel's number and my build, so asking again gives nothing new.
//! - A rematch (`kind` DUEL_KIND_REMATCH): a lost defense result of mine (Builds.def), once, against the attacker's
//!   ghost of that run (saved by the same `finish_run` that wrote the result), while the attacker's Builds keep it. My side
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

/// every draw of a duel: H(season secret, owner, duel_no, salt); `salt` tells the draws of one duel apart
fn draw(ss: &SeasonSecret, owner: &Pubkey, dno: u32, salt: u8) -> [u8; 32] {
    hashv(&[&b"mochi-duel"[..], &ss.secret[..], owner.as_ref(), &dno.to_le_bytes()[..], &[salt][..]]).to_bytes()
}
fn check_season_secret(ss: &SeasonSecret, season: u32) -> Result<()> {
    require!(ss.magic == SSECRET_MAGIC && ss.season == season && ss.set == 1, GameError::BadAccount);
    Ok(())
}
/// my saved build in `slot` of my Builds: its run number, rules and day (the run's last)
fn my_build(b: &Builds, slot: usize) -> Result<(u32, u8, u8)> {
    require!(slot < MAX_GHOSTS && b.set().refs[slot].live == 1, GameError::BadStatus);
    let g = b.set().refs[slot];
    Ok((g.run_no, if g.rules == RULES_SPRINT { RULES_SPRINT } else { RULES_CLASSIC }, g.end_day))
}

/// Step 1 of a duel with my build in `slot`: the wallets it may meet (Player.duel_cand). Rolled once per duel and
/// build; asked again for the same build it keeps them.
pub fn do_duel_roll(ctx: Context<DuelRoll>, slot: u8) -> Result<()> {
    season_active(&ctx.accounts.season)?;
    let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
    let (b, ix, ss) = (ctx.accounts.builds.load()?, ctx.accounts.runs.load()?, ctx.accounts.season_secret.load()?);
    require!(ctx.accounts.season.id == pl.season, GameError::BadAccount);
    arena::check_builds(&b, pl.season, &pl.owner)?;
    check_season_secret(&ss, pl.season)?;
    let (run, rules, day) = my_build(&b, slot as usize)?;
    arena::check_runs(&ix, pl.season, rules)?;
    if pl.duel_cand_run != run {
        let owner = pl.owner;
        let h = draw(&ss, &owner, pl.duel_no ^ run.rotate_left(16), 4);
        pl.duel_cand = [Pubkey::default(); CANDS];
        pl.duel_cand_n = ix.roll(day, &owner, u64::from_le_bytes(h[..8].try_into().unwrap()), &mut pl.duel_cand) as u8;
        pl.duel_cand_run = run;
    }
    Ok(())
}

/// `kind` DUEL_KIND_BUILD: `arg` = my ghost slot (0..MAX_GHOSTS) in my Builds, the remaining accounts = the Builds of
/// the wallets `duel_roll` rolled for it, in order; DUEL_KIND_REMATCH: `arg` = the defense result's number
/// (DefEntry.n), the remaining account = the attacker's Builds
pub fn do_duel(ctx: Context<Duel>, kind: u8, arg: u16) -> Result<()> {
    season_active(&ctx.accounts.season)?;
    let mut pl = player_mut(&ctx.accounts.player, &ctx.accounts.owner)?;
    let mut b = ctx.accounts.builds.load_mut()?;
    require!(ctx.accounts.season.id == pl.season, GameError::BadAccount);
    arena::check_builds(&b, pl.season, &pl.owner)?;
    let ss = ctx.accounts.season_secret.load()?;
    check_season_secret(&ss, pl.season)?;
    let mut p = town::profile_mut(&ctx.accounts.profile, &ctx.accounts.owner)?;
    town::check_profile_of(&p, &pl.owner)?;

    let now = town::now_ms()?;
    let today = climb::game_day(now) as u16;
    let rematch = kind == DUEL_KIND_REMATCH;
    require!(kind == DUEL_KIND_BUILD || rematch, GameError::BadArgs);
    let counted = !rematch && u16::from_le_bytes(p.duel_day) != today + 1;
    if pl.duel_pday != today + 1 {
        pl.duel_pday = today + 1;
        pl.duel_prac = 0;
    }
    require!(counted || pl.duel_prac < DUEL_PRACTICE_PER_DAY, GameError::NoRuns);
    let (owner, dno) = (pl.owner, pl.duel_no);
    let rnd = |salt: u8| u32_of(&draw(&ss, &owner, dno, salt));

    // ---- the two sides ----
    let (mine, opp, day, rules, who): (Build, Build, u8, u8, Option<Pubkey>);
    if rematch {
        require!(arg != 0, GameError::BadArgs);
        let e = b.def.iter().find(|e| e.n == arg).copied().ok_or(GameError::BadStatus)?;
        require!(e.flags & (DEF_WON | DEF_REMATCHED) == 0, GameError::BadStatus);
        arena::check_cands(&[e.opp], ctx.remaining_accounts, pl.season)?;
        let their = arena::view(&ctx.remaining_accounts[0])?;
        let k = (0..MAX_GHOSTS).find(|&k| their.set().refs[k].live == 1 && their.set().refs[k].run_no == e.opp_run).ok_or(GameError::BadStatus)?;
        rules = if e.flags & DEF_SPRINT != 0 { RULES_SPRINT } else { RULES_CLASSIC };
        day = e.day;
        opp = their.set().build(k, day);
        // my side: my ghost of those rules nearest the day, the same hero first (routes/duel.ts rematchBuild)
        let mg = b.set();
        let rank = |j: usize| {
            let r = &mg.refs[j];
            (r.end_day as i32 - day as i32).unsigned_abs() * 2 + if r.hero == e.hero { 0 } else { 1 }
        };
        let j = (0..MAX_GHOSTS)
            .filter(|&j| mg.refs[j].live == 1 && (mg.refs[j].rules == RULES_SPRINT) == sprint_of(rules))
            .min_by_key(|&j| (rank(j), u32::MAX - mg.refs[j].run_no))
            .ok_or(GameError::BadStatus)?;
        mine = mg.build(j, core::cmp::min(day, mg.refs[j].end_day));
        who = Some(e.opp);
        b.def[(e.n as usize) % DEF_LOG].flags |= DEF_REMATCHED;
    } else {
        let (run, ru, d) = my_build(&b, arg as usize)?;
        (rules, day) = (ru, d);
        mine = b.set().build(arg as usize, day);
        require!(pl.duel_cand_run == run, GameError::WrongOpponent);
        arena::check_cands(&pl.duel_cand[..pl.duel_cand_n as usize], ctx.remaining_accounts, pl.season)?;
        // another player's ghost of these rules that reached this day; another hero than mine first (avoidMirror)
        let got = {
            let loaded = ctx.remaining_accounts.iter().map(arena::view).collect::<Result<Vec<_>>>()?;
            let refs: Vec<&Builds> = loaded.iter().map(|x| &**x).collect();
            let avoid = if rnd(1) % 2 == 0 { Some(mine.hero) } else { None };
            arena::pick(&refs, &owner, rules, day, avoid, &mut 0, &mut ((rnd(2) as u64) << 8 | 1)).map(|x| (x.build, refs[x.cand].owner))
        };
        if let Some((o, w)) = got {
            (opp, who) = (o, Some(w));
        } else {
            let d = (day as usize).clamp(1, BOT_DAYS) - 1;
            let bots = if sprint_of(rules) { &SPRINT_BOT_BUILDS } else { &BOT_BUILDS };
            (opp, who) = (bots[d][(rnd(3) % BOT_K as u32) as usize], None);
        }
        pl.duel_cand_run = 0;
        pl.duel_cand_n = 0;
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
    pl.duel_opp_seat = who.is_some() as u8;
    pl.duel_opp_owner = who.unwrap_or_default();
    pl.duel_me = build_bytes(&mine);
    pl.duel_opp = build_bytes(&opp);
    Ok(())
}

/// duel_roll: owner or session key, their Player and Builds, the index of the build's rules, the season secret
#[derive(Accounts)]
pub struct DuelRoll<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
    pub builds: AccountLoader<'info, Builds>,
    pub runs: AccountLoader<'info, RunIndex>,
    pub season: Account<'info, GameSeason>,
    #[account(seeds = [b"season_secret".as_ref(), &season.id.to_le_bytes()], bump)]
    pub season_secret: AccountLoader<'info, SeasonSecret>,
}

/// owner or session key, their Player (season) and Builds, the season secret (the seed), the wallet's Profile
#[derive(Accounts)]
pub struct Duel<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub player: AccountLoader<'info, Player>,
    #[account(mut)]
    pub builds: AccountLoader<'info, Builds>,
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
    pub season: Account<'info, GameSeason>,
    #[account(seeds = [b"season_secret".as_ref(), &season.id.to_le_bytes()], bump)]
    pub season_secret: AccountLoader<'info, SeasonSecret>,
}
