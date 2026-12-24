//! Tower equipment on chain (src/shared/gear.ts; the fight numbers: engine tower.rs gear_fx). One lasting `Gear` account
//! per wallet (PDA ["gear", owner]), made with the Tower's fight slices before the first counted climb and delegated
//! with them. The Tower account cannot grow once it lives on the TEE, hence an account of its own.
//!
//! PUBLIC on the TEE: nothing in it is secret and no waiting roll is ever stored (a roll exists only once it is applied).
//! It has no session of its own: every instruction checks the signer against the owner's Tower (owner or session key).
//!
//! Only the Tower reads equipment. Nothing here enters a run or a Build (Arena equality).
//!
//! Randomness: drops come from the climb's own VRF seed (it exists only after the team is locked); an upgrade, a reroll
//! and the slot pick of a waiting piece are VRF requests (`gear_request` → `gear_apply`), paid at the request.
//! Not here yet: the guiding lantern, equipment on the Moon Market.
use crate::*;
use mochi_engine::farm::Farm;
use mochi_engine::rng::{Fnv, Rng};
use mochi_engine::tower_data::*;

pub const GEAR_MAGIC: u32 = 0x4D47_5231; // "MGR1"
pub const GEAR_LAYOUT: u16 = 1;
/// the bag and what the 10 heroes wear (3 slots each)
pub const ITEMS_MAX: usize = GEAR_BAG + 3 * climb::NH;
pub const CHOICES_MAX: usize = 16;
/// the F3 gift and the four bosses
pub const DROPS_MAX: usize = 1 + BOSS_DROPS.len();

pub const SLOT_WEAPON: u8 = 0;
pub const SLOT_ARMOUR: u8 = 1;
pub const SLOT_CHARM: u8 = 2;
/// specials (or charm kinds) per slot
const KINDS: [u32; 3] = [3, 2, 2];

/// never tradable: T1, worn once, upgraded, or made from a worn Kit
pub const GF_BOUND: u8 = 1;
/// a rerolled special waits for keep or take (`next_kind`, `next_step`)
pub const GF_NEXT: u8 = 2;

/// a piece. kind = the special's index (towerGear.ts WEAPON_SPECIALS / ARMOUR_SPECIALS) or the charm kind; left = climbs
/// left (0 = broken: worn, but gives nothing); on = hero + 1; rolls = rerolls since the last best step
#[zero_copy]
#[derive(Default, Debug, PartialEq, Eq)]
pub struct GearRec {
    pub id: u16,
    pub slot: u8,
    pub tier: u8,
    pub kind: u8,
    pub step: u8,
    pub left: u8,
    pub on: u8,
    pub flags: u8,
    pub rolls: u8,
    pub next_kind: u8,
    pub next_step: u8,
}
/// a piece that waits for the player to pick its slot
#[zero_copy]
#[derive(Default)]
pub struct ChoiceRec {
    pub id: u16,
    pub tier: u8,
    pub _p: u8,
}
pub const DK_ITEM: u8 = 1;
pub const DK_PARTS: u8 = 2;
pub const DK_CHOICE: u8 = 3;
/// what the last counted climb dropped: DK_ITEM (id), DK_PARTS (n parts of the slot: the bag was full), DK_CHOICE (id)
#[zero_copy]
#[derive(Default)]
pub struct DropRec {
    pub id: u16,
    pub floor: u8,
    pub sure: u8,
    pub kind: u8,
    pub slot: u8,
    pub tier: u8,
    pub n: u8,
}

pub const GR_NONE: u8 = 0;
pub const GR_UP: u8 = 1;
pub const GR_ROLL: u8 = 2;
pub const GR_CHOOSE: u8 = 3;

#[account(zero_copy)]
pub struct Gear {
    pub owner: Pubkey,
    /// slot of the pending request (retry after VRF_TIMEOUT_SLOTS)
    pub req_slot: u64,
    pub magic: u32,
    /// the pending (or last) request's number
    pub req: u32,
    /// week of the T3 count
    pub week: u32,
    /// the climb the `drops` / `broke` lists are about
    pub climb_no: u32,
    pub layout: u16,
    pub next_id: u16,
    pub parts: [u16; 3],
    /// the request's piece (GR_CHOOSE: the choice)
    pub req_item: u16,
    /// GR_NONE when nothing waits
    pub req_kind: u8,
    /// GR_ROLL: 1 = keep the special's kind; GR_CHOOSE: the slot
    pub req_arg: u8,
    /// the last request's answer: its kind, and for an upgrade whether it worked, the tier now, failed tries in a row
    pub res_kind: u8,
    pub res_ok: u8,
    pub res_tier: u8,
    pub res_tries: u8,
    /// T2 → T3 upgrades done in `week`
    pub t3: u8,
    /// the F3 gift was given
    pub gift: u8,
    /// failed upgrade tries in a row, per slot [T1 → T2, T2 → T3]
    pub tries: [[u8; 2]; 3],
    /// per boss (BOSS_DROPS order): counted clears since its last sure drop
    pub clears: [u8; 4],
    pub n_items: u8,
    pub n_choices: u8,
    pub n_drops: u8,
    pub n_broke: u8,
    /// pieces that broke in the last counted climb
    pub broke: [u16; 9],
    pub drops: [DropRec; DROPS_MAX],
    pub choices: [ChoiceRec; CHOICES_MAX],
    pub items: [GearRec; ITEMS_MAX],
    /// zeros, kept for the guiding lantern (shards and steps per zone, cores, the day of the last core: 20 B) and
    /// what comes after it: the account cannot grow once it is on the TEE
    pub reserved: [u8; RESERVED],
}
pub const RESERVED: usize = 68;
pub const GEAR_SIZE: usize = core::mem::size_of::<Gear>();
// the browser reads it at fixed offsets (features/chain/gearChain.ts)
const _: () = assert!(core::mem::size_of::<GearRec>() == 12 && ITEMS_MAX == 60 && BOSS_DROPS.len() == 4);
const _: () = assert!(core::mem::offset_of!(Gear, items) == 212 && GEAR_SIZE == 1000);

pub fn gear_pda(owner: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"gear", owner.as_ref()], &crate::ID).0
}
pub fn check_gear(g: &Gear, owner: &Pubkey) -> Result<()> {
    require!(g.magic == GEAR_MAGIC && g.layout == GEAR_LAYOUT, GameError::BadLayout);
    require_keys_eq!(g.owner, *owner, GameError::BadAccount);
    Ok(())
}
fn new_id(g: &mut Gear) -> u16 {
    g.next_id = g.next_id.wrapping_add(1);
    if g.next_id == 0 {
        g.next_id = 1;
    }
    g.next_id
}
fn item_at(g: &Gear, id: u16) -> Option<usize> {
    if id == 0 {
        return None;
    }
    g.items[..g.n_items as usize].iter().position(|x| x.id == id)
}
fn bag_count(g: &Gear) -> usize {
    g.items[..g.n_items as usize].iter().filter(|x| x.on == 0).count()
}
fn worn_at(g: &Gear, on: u8, slot: u8) -> Option<usize> {
    g.items[..g.n_items as usize].iter().position(|x| x.on == on && x.slot == slot)
}
fn remove_item(g: &mut Gear, i: usize) {
    let n = g.n_items as usize;
    g.items.copy_within(i + 1..n, i);
    g.items[n - 1] = GearRec::default();
    g.n_items -= 1;
}
fn add_parts(g: &mut Gear, slot: u8, n: u16) {
    g.parts[slot as usize] = g.parts[slot as usize].saturating_add(n);
}

/// a chance in ppm
fn hit(rng: &mut Rng, ppm: u32) -> bool {
    ((rng.next_u32() as u64 * 1_000_000) >> 32) < ppm as u64
}
/// a special's step: the better, the rarer (gear.ts rollStep)
fn roll_step(rng: &mut Rng) -> u8 {
    let mut x = ((rng.next_u32() as u64 * 1_000_000) >> 32) as u32;
    for (i, &o) in SPECIAL_ODDS[..SPECIAL_STEPS - 1].iter().enumerate() {
        if x < o {
            return i as u8;
        }
        x -= o;
    }
    SPECIAL_STEPS as u8 - 1
}
fn make_piece(g: &mut Gear, slot: u8, tier: u8, rng: &mut Rng) -> GearRec {
    let kind = rng.int(KINDS[slot as usize]) as u8;
    let step = roll_step(rng);
    GearRec {
        id: new_id(g),
        slot,
        tier,
        kind,
        step: if slot == SLOT_CHARM { 0 } else { step },
        left: GEAR_RUNS,
        flags: if tier == 1 { GF_BOUND } else { 0 },
        ..GearRec::default()
    }
}
/// a new piece into the bag, or, with a full bag, its parts (nothing is lost)
fn drop_piece(g: &mut Gear, slot: u8, tier: u8, rng: &mut Rng) -> DropRec {
    if bag_count(g) >= GEAR_BAG || g.n_items as usize >= ITEMS_MAX {
        let n = SCRAP_PARTS[tier as usize];
        add_parts(g, slot, n);
        return DropRec { kind: DK_PARTS, slot, tier, n: n as u8, ..DropRec::default() };
    }
    let x = make_piece(g, slot, tier, rng);
    g.items[g.n_items as usize] = x;
    g.n_items += 1;
    DropRec { id: x.id, kind: DK_ITEM, slot, tier, ..DropRec::default() }
}
/// a piece whose slot the player picks; with no room to wait it is a piece of a rolled slot
fn drop_choice(g: &mut Gear, tier: u8, rng: &mut Rng) -> DropRec {
    if g.n_choices as usize >= CHOICES_MAX {
        let slot = rng.int(3) as u8;
        return drop_piece(g, slot, tier, rng);
    }
    let id = new_id(g);
    g.choices[g.n_choices as usize] = ChoiceRec { id, tier, _p: 0 };
    g.n_choices += 1;
    DropRec { id, kind: DK_CHOICE, tier, ..DropRec::default() }
}

/// tower_lock: each hero's working set for the engine (packGear), and one use off every piece it wears. Taken at the
/// lock, so nothing done to the bag during a climb changes what the climb was fought with.
pub fn lock_sets(g: &mut Gear, heroes: &[u8; 3], climb_no: u32) -> [u16; 3] {
    let mut out = [0u16; 3];
    g.climb_no = climb_no;
    g.n_drops = 0;
    g.n_broke = 0;
    g.drops = [DropRec::default(); DROPS_MAX];
    g.broke = [0; 9];
    for k in 0..g.n_items as usize {
        let x = g.items[k];
        let Some(i) = heroes.iter().position(|&h| x.on == h + 1) else { continue };
        if x.left == 0 {
            continue;
        }
        let (tier, kind, step) = (x.tier as u16, x.kind as u16, x.step as u16);
        out[i] |= match x.slot {
            SLOT_WEAPON => tier | kind << 2 | step << 4,
            SLOT_ARMOUR => tier << 7 | kind << 9 | step << 10,
            _ => tier << 13 | kind << 15,
        };
        g.items[k].left -= 1;
        if g.items[k].left == 0 && (g.n_broke as usize) < g.broke.len() {
            g.broke[g.n_broke as usize] = x.id;
            g.n_broke += 1;
        }
    }
    out
}

/// the climb's payout (gear.ts climbDrops): the F3 gift once, then every boss cleared
pub fn climb_drops(g: &mut Gear, reached: u8, seed: u32, climb_no: u32) {
    let mut rng = Rng::new(Fnv::new().s("tower-gear").n(seed as u64).n(climb_no as u64).get());
    let push = |g: &mut Gear, floor: u8, sure: bool, d: DropRec| {
        g.drops[g.n_drops as usize] = DropRec { floor, sure: sure as u8, ..d };
        g.n_drops += 1;
    };
    g.n_drops = 0;
    if reached >= GIFT_FLOOR && g.gift == 0 {
        g.gift = 1;
        let d = drop_choice(g, 1, &mut rng);
        push(g, GIFT_FLOOR, true, d);
    }
    for (k, b) in BOSS_DROPS.iter().enumerate() {
        let [floor, slot, low, high, odds, sure_at, sure_tier] = *b;
        if (reached as u32) < floor {
            continue;
        }
        let n = g.clears[k] + 1;
        let sure = n as u32 >= sure_at;
        g.clears[k] = if sure { 0 } else { n };
        let got = hit(&mut rng, DROP_ODDS);
        if !sure && !got {
            continue;
        }
        let tier = if sure {
            sure_tier
        } else if hit(&mut rng, odds) {
            high
        } else {
            low
        } as u8;
        let d = if slot == 255 { drop_choice(g, tier, &mut rng) } else { drop_piece(g, slot as u8, tier, &mut rng) };
        push(g, floor as u8, sure, d);
    }
}

/// Kit → equipment (gear.ts openGear): T1 / T2 → weapon + armour of the tier, T3 → weapon T3 + armour T2; a worn Kit's
/// pieces stay worn; worn Kits first. A Kit whose pieces do not fit the bag stays and is turned once there is room.
fn convert_kits(g: &mut Gear, s: &mut store::Store, owner: &Pubkey) {
    let seed = u32::from_le_bytes(owner.to_bytes()[..4].try_into().unwrap());
    for worn in [true, false] {
        let mut i = 0;
        while i < s.n_kit as usize {
            let k = s.kit[i];
            if (k.on != 0) != worn {
                i += 1;
                continue;
            }
            let wears = [SLOT_WEAPON, SLOT_ARMOUR].map(|slot| k.on != 0 && worn_at(g, k.on, slot).is_none());
            if bag_count(g) + wears.iter().filter(|w| !**w).count() > GEAR_BAG {
                i += 1;
                continue;
            }
            for (slot, wear) in wears.into_iter().enumerate() {
                let tier = if k.tier == 3 && slot as u8 == SLOT_ARMOUR { 2 } else { k.tier };
                let mut rng = Rng::new(Fnv::new().s("kit").n(seed as u64).n(k.id as u64).n(slot as u64).get());
                let mut x = make_piece(g, slot as u8, tier, &mut rng);
                x.left = k.uses.div_ceil(2).clamp(1, GEAR_RUNS);
                if wear {
                    x.on = k.on;
                    x.flags |= GF_BOUND;
                }
                g.items[g.n_items as usize] = x;
                g.n_items += 1;
            }
            store::remove_kit(s, i);
        }
    }
}

// ---------------- player ops (gear_act: a batch, all-or-nothing) ----------------

/// each op is 4 bytes: [op, id (u16), argument]
pub const GOP_EQUIP: u8 = 1;
pub const GOP_OFF: u8 = 2;
pub const GOP_REPAIR: u8 = 3;
pub const GOP_SCRAP: u8 = 4;
/// argument 1 = take the new special, 0 = keep the old one
pub const GOP_PICK: u8 = 5;
/// turn the store's Kits into equipment (id and argument 0)
pub const GOP_KITS: u8 = 6;
pub const MAX_GEAR_OPS: usize = 30;

/// one op on a piece; returns the ore it costs
fn apply_op(g: &mut Gear, op: u8, id: u16, arg: u8, owned: &dyn Fn(u8) -> bool, ore: i64) -> Result<i64> {
    let k = item_at(g, id).ok_or(GameError::NoItem)?;
    let x = g.items[k];
    match op {
        GOP_EQUIP => {
            require!((arg as usize) < climb::NH && owned(arg), GameError::NotOwner);
            if x.on == arg + 1 {
                return Ok(0);
            }
            // a piece from the bag swaps with the worn one; a piece from another hero sends the worn one to the bag
            if let Some(w) = worn_at(g, arg + 1, x.slot) {
                require!(x.on == 0 || bag_count(g) < GEAR_BAG, GameError::StoreFull);
                g.items[w].on = 0;
            }
            g.items[k].on = arg + 1;
            g.items[k].flags |= GF_BOUND;
        }
        GOP_OFF => {
            if x.on != 0 {
                require!(bag_count(g) < GEAR_BAG, GameError::StoreFull);
                g.items[k].on = 0;
            }
        }
        GOP_REPAIR => {
            require!(x.left < GEAR_RUNS, GameError::BadStatus);
            let cost = REPAIR_ORE[x.tier as usize];
            require!(ore >= cost, GameError::NotEnough);
            g.items[k].left = GEAR_RUNS;
            return Ok(cost);
        }
        GOP_SCRAP => {
            require!(x.on == 0, GameError::BadStatus);
            remove_item(g, k);
            add_parts(g, x.slot, SCRAP_PARTS[x.tier as usize]);
        }
        GOP_PICK => {
            require!(x.flags & GF_NEXT != 0, GameError::BadStatus);
            require!(arg <= 1, GameError::BadArgs);
            if arg == 1 {
                g.items[k].kind = x.next_kind;
                g.items[k].step = x.next_step;
            }
            g.items[k].next_kind = 0;
            g.items[k].next_step = 0;
            g.items[k].flags &= !GF_NEXT;
        }
        _ => return err!(GameError::BadAction),
    }
    Ok(0)
}

pub fn do_gear_act(ctx: Context<GearAct>, ops: Vec<u8>) -> Result<()> {
    let a = &ctx.accounts;
    let mut t = a.tower.load_mut()?;
    climb::tower_signer(&t, &a.signer)?;
    let mut g = a.gear.load_mut()?;
    check_gear(&g, &t.owner)?;
    require!(g.req_kind == GR_NONE, GameError::Pending);
    require!(!ops.is_empty() && ops.len() % 4 == 0 && ops.len() <= 4 * MAX_GEAR_OPS, GameError::BatchSize);
    let mut p = a.profile.load_mut()?;
    town::check_profile_of(&p, &t.owner)?;
    let mut f = Farm::from_bytes(&p.farm);
    let mut spent = 0;
    for o in ops.chunks_exact(4) {
        if o[0] == GOP_KITS {
            let owner = t.owner;
            convert_kits(&mut g, &mut t.store, &owner);
            continue;
        }
        spent += apply_op(&mut g, o[0], u16::from_le_bytes([o[1], o[2]]), o[3], &|h| f.owns_hero(h), f.res[1] - spent)?;
    }
    if spent > 0 {
        f.res[1] -= spent;
        p.farm = *f.as_bytes();
    }
    Ok(())
}

// ---------------- random ops (VRF): upgrade, reroll, the slot of a waiting piece ----------------

/// checks a request and takes what it costs (a part here; returns the ore)
fn begin_request(g: &mut Gear, kind: u8, id: u16, arg: u8, ore: i64, week: u32) -> Result<i64> {
    require!(g.req_kind == GR_NONE, GameError::Pending);
    let cost = if kind == GR_CHOOSE {
        require!(id != 0 && g.choices[..g.n_choices as usize].iter().any(|c| c.id == id), GameError::NoItem);
        require!(arg <= SLOT_CHARM, GameError::BadArgs);
        0
    } else {
        let x = g.items[item_at(g, id).ok_or(GameError::NoItem)?];
        require!(x.flags & GF_NEXT == 0, GameError::BadStatus);
        match kind {
            GR_UP => {
                require!(x.tier < 3, GameError::BadStatus);
                if g.week != week {
                    g.week = week;
                    g.t3 = 0;
                }
                require!(x.tier == 1 || g.t3 < T3_WEEK, GameError::ClaimedToday);
                require!(g.parts[x.slot as usize] >= 1, GameError::NotEnough);
                UP_ORE[x.tier as usize]
            }
            GR_ROLL => {
                require!(x.slot != SLOT_CHARM && arg <= 1, GameError::BadArgs);
                REROLL_ORE[x.tier as usize]
            }
            _ => return err!(GameError::BadAction),
        }
    };
    require!(ore >= cost, GameError::NotEnough);
    if kind == GR_UP {
        let slot = g.items[item_at(g, id).unwrap()].slot as usize;
        g.parts[slot] -= 1;
    }
    g.req_kind = kind;
    g.req_item = id;
    g.req_arg = arg;
    g.req = g.req.wrapping_add(1);
    Ok(cost)
}

/// the answer to the pending request
fn finish_request(g: &mut Gear, rng: &mut Rng, week: u32) {
    let (kind, id, arg) = (g.req_kind, g.req_item, g.req_arg);
    g.req_kind = GR_NONE;
    (g.res_kind, g.res_ok, g.res_tier, g.res_tries) = (kind, 0, 0, 0);
    if kind == GR_CHOOSE {
        let n = g.n_choices as usize;
        let Some(i) = g.choices[..n].iter().position(|c| c.id == id) else { return };
        let tier = g.choices[i].tier;
        g.choices.copy_within(i + 1..n, i);
        g.choices[n - 1] = ChoiceRec::default();
        g.n_choices -= 1;
        drop_piece(g, arg, tier, rng);
        (g.res_ok, g.res_tier) = (1, tier);
        return;
    }
    // (always there: every other op waits for the answer)
    let Some(k) = item_at(g, id) else { return };
    let x = g.items[k];
    if kind == GR_UP {
        let (s, i) = (x.slot as usize, x.tier as usize - 1);
        let tries = g.tries[s][i] + 1;
        let lucky = hit(rng, UP_ODDS[x.tier as usize]);
        let ok = lucky || tries >= UP_SURE[x.tier as usize];
        g.tries[s][i] = if ok { 0 } else { tries };
        if ok {
            if x.tier == 2 {
                if g.week != week {
                    g.week = week;
                    g.t3 = 0;
                }
                g.t3 += 1;
            }
            g.items[k].tier += 1;
            g.items[k].flags |= GF_BOUND;
        }
        (g.res_ok, g.res_tier, g.res_tries) = (ok as u8, g.items[k].tier, g.tries[s][i]);
    } else {
        let next = if arg == 1 { x.kind } else { rng.int(KINDS[x.slot as usize]) as u8 };
        let rolls = x.rolls + 1;
        let best = SPECIAL_STEPS as u8 - 1;
        let step = if rolls >= REROLL_SURE { best } else { roll_step(rng) };
        g.items[k].rolls = if step == best { 0 } else { rolls };
        g.items[k].next_kind = next;
        g.items[k].next_step = step;
        g.items[k].flags |= GF_NEXT;
        (g.res_ok, g.res_tier) = (1, x.tier);
    }
}

/// REQUEST: pay now, the VRF callback rolls it; no other equipment op until it is answered
pub fn do_gear_request(ctx: Context<GearRequest>, kind: u8, id: u16, arg: u8) -> Result<()> {
    let now = town::now_ms()?;
    let (owner, req) = {
        let a = &ctx.accounts;
        let t = a.tower.load()?;
        climb::tower_signer(&t, &a.signer)?;
        let mut g = a.gear.load_mut()?;
        check_gear(&g, &t.owner)?;
        let mut p = a.profile.load_mut()?;
        town::check_profile_of(&p, &t.owner)?;
        let mut f = Farm::from_bytes(&p.farm);
        let cost = begin_request(&mut g, kind, id, arg, f.res[1], store::week_of(now))?;
        f.res[1] -= cost;
        p.farm = *f.as_bytes();
        g.req_slot = Clock::get()?.slot;
        (t.owner, g.req)
    };
    request_roll(&ctx, owner, req)
}
/// the same request again, once the last one timed out
pub fn do_retry_gear(ctx: Context<GearRequest>) -> Result<()> {
    let slot = Clock::get()?.slot;
    let (owner, req) = {
        let a = &ctx.accounts;
        let t = a.tower.load()?;
        climb::tower_signer(&t, &a.signer)?;
        let mut g = a.gear.load_mut()?;
        check_gear(&g, &t.owner)?;
        require!(g.req_kind != GR_NONE, GameError::BadStatus);
        require!(slot >= g.req_slot + VRF_TIMEOUT_SLOTS, GameError::BadTime);
        g.req_slot = slot;
        (t.owner, g.req)
    };
    request_roll(&ctx, owner, req)
}
fn request_roll(ctx: &Context<GearRequest>, owner: Pubkey, req: u32) -> Result<()> {
    let a = &ctx.accounts;
    let caller_seed = hashv(&[&b"mochi-gear"[..], owner.as_ref(), &req.to_le_bytes()[..]]).to_bytes();
    let metas = [(a.gear.key(), true)];
    let ix = vrf_request_ix(a.signer.key(), a.oracle_queue.key(), &caller_seed, instruction::GearApply::DISCRIMINATOR, &metas, &req.to_le_bytes());
    if cfg!(feature = "local") {
        return Ok(()); // local validator: the admin answers with `local_gear_apply`
    }
    invoke_vrf(&ix, a.signer.to_account_info(), a.program_identity.to_account_info(), a.oracle_queue.to_account_info(), a.slot_hashes.to_account_info())
}
/// APPLY (the VRF callback): once per request
pub fn do_gear_apply(gear: &AccountLoader<Gear>, randomness: &[u8; 32], req: u32) -> Result<()> {
    let now = town::now_ms()?;
    let mut g = gear.load_mut()?;
    require!(g.magic == GEAR_MAGIC && g.layout == GEAR_LAYOUT, GameError::BadLayout);
    require!(g.req_kind != GR_NONE && g.req == req, GameError::StaleCallback);
    let h = hashv(&[&b"mochi-gear"[..], &randomness[..], g.owner.as_ref(), &req.to_le_bytes()[..]]).to_bytes();
    finish_request(&mut g, &mut Rng::new(u32_of(&h)), store::week_of(now));
    Ok(())
}

// ---------------- accounts ----------------

pub fn do_init_gear(ctx: Context<InitGear>) -> Result<()> {
    let a = &ctx.accounts;
    prefund(&a.owner, &a.gear.to_account_info(), &a.system_program, 0)?;
    let mut g = a.gear.load_init()?;
    g.magic = GEAR_MAGIC;
    g.layout = GEAR_LAYOUT;
    g.owner = a.owner.key();
    Ok(())
}

#[derive(Accounts)]
pub struct InitGear<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init, payer = owner, space = 8 + GEAR_SIZE, seeds = [b"gear".as_ref(), owner.key().as_ref()], bump)]
    pub gear: AccountLoader<'info, Gear>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct GearAct<'info> {
    pub signer: Signer<'info>,
    /// names the owner and the session key; its store's Kits are turned into equipment
    #[account(mut)]
    pub tower: AccountLoader<'info, climb::Tower>,
    #[account(mut)]
    pub gear: AccountLoader<'info, Gear>,
    /// the town's ore (checked: the Tower owner's)
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
}

#[derive(Accounts)]
pub struct GearRequest<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    pub tower: AccountLoader<'info, climb::Tower>,
    #[account(mut)]
    pub gear: AccountLoader<'info, Gear>,
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
    /// CHECK: the ephemeral VRF queue
    #[account(mut, address = DEFAULT_EPHEMERAL_QUEUE.to_bytes().into())]
    pub oracle_queue: UncheckedAccount<'info>,
    /// CHECK: this program's VRF identity PDA (["identity"]); signs the request
    #[account(address = VRF_IDENTITY)]
    pub program_identity: UncheckedAccount<'info>,
    pub vrf_program: Program<'info, VrfProgram>,
    /// CHECK: slot hashes sysvar
    #[account(address = SLOT_HASHES_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct GearApply<'info> {
    /// the VRF program's scoped identity for this program: proves the VRF program sent this callback
    #[account(address = VRF_SCOPED_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(mut)]
    pub gear: AccountLoader<'info, Gear>,
}

#[cfg(feature = "local")]
#[derive(Accounts)]
pub struct LocalGear<'info> {
    pub admin: Signer<'info>,
    pub season: Account<'info, GameSeason>,
    #[account(mut)]
    pub gear: AccountLoader<'info, Gear>,
}
/// LOCAL VALIDATOR ONLY: test pieces and parts
#[cfg(feature = "local")]
pub fn grant(g: &mut Gear, slot: u8, tier: u8, parts: u8, seed: u32) -> Result<()> {
    require!(slot <= SLOT_CHARM && tier <= 3, GameError::BadArgs);
    if tier > 0 {
        drop_piece(g, slot, tier, &mut Rng::new(seed));
    }
    add_parts(g, slot, parts as u16);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use mochi_engine::tower::gear_fx;

    fn empty() -> Box<Gear> {
        Box::new(bytemuck::Zeroable::zeroed())
    }
    fn store() -> Box<store::Store> {
        Box::new(bytemuck::Zeroable::zeroed())
    }
    fn put(g: &mut Gear, slot: u8, tier: u8, on: u8) -> u16 {
        let x = make_piece(g, slot, tier, &mut Rng::new(7));
        g.items[g.n_items as usize] = GearRec { on, ..x };
        g.n_items += 1;
        x.id
    }
    const ANY: &dyn Fn(u8) -> bool = &|_| true;

    #[test]
    fn a_climb_takes_one_use_and_a_broken_piece_gives_nothing() {
        let mut g = empty();
        let w = put(&mut g, SLOT_WEAPON, 3, 1);
        let a = put(&mut g, SLOT_ARMOUR, 2, 1);
        put(&mut g, SLOT_CHARM, 1, 5); // another hero's, not in the team
        g.items[1].left = 1;
        let set = lock_sets(&mut g, &[0, 1, 2], 1);
        assert!(set[0] != 0 && set[1] == 0 && set[2] == 0);
        let fx = gear_fx(set[0], mochi_engine::tower::BAND_FULL);
        assert_eq!((fx.atk_p, fx.hp_p), (1_000_000 + GEAR_BASE[3], 1_000_000 + GEAR_BASE[2]));
        assert_eq!((g.items[0].left, g.items[1].left, g.items[2].left), (GEAR_RUNS - 1, 0, GEAR_RUNS));
        assert_eq!((g.n_broke, g.broke[0]), (1, a));
        // the next climb: the broken armour is worn but gives nothing, and does not go below 0
        let fx = gear_fx(lock_sets(&mut g, &[0, 1, 2], 2)[0], mochi_engine::tower::BAND_FULL);
        assert_eq!(fx.hp_p, 1_000_000);
        assert_eq!((g.items[1].left, g.n_broke), (0, 0));
        assert!(apply_op(&mut g, GOP_REPAIR, a, 0, ANY, REPAIR_ORE[2] - 1).is_err());
        assert_eq!(apply_op(&mut g, GOP_REPAIR, a, 0, ANY, REPAIR_ORE[2]).unwrap(), REPAIR_ORE[2]);
        assert_eq!(g.items[1].left, GEAR_RUNS);
        assert!(apply_op(&mut g, GOP_REPAIR, 999, 0, ANY, 999).is_err());
        assert!(apply_op(&mut g, GOP_SCRAP, w, 0, ANY, 0).is_err()); // worn
    }

    #[test]
    fn equip_swaps_and_never_overfills_the_bag() {
        let mut g = empty();
        let a = put(&mut g, SLOT_WEAPON, 1, 0);
        let b = put(&mut g, SLOT_WEAPON, 2, 0);
        apply_op(&mut g, GOP_EQUIP, a, 3, ANY, 0).unwrap();
        apply_op(&mut g, GOP_EQUIP, b, 3, ANY, 0).unwrap();
        assert_eq!((g.items[0].on, g.items[1].on), (0, 4));
        assert!(g.items[1].flags & GF_BOUND != 0);
        assert!(apply_op(&mut g, GOP_EQUIP, a, 3, &|_| false, 0).is_err());
        apply_op(&mut g, GOP_EQUIP, a, 4, ANY, 0).unwrap();
        while bag_count(&g) < GEAR_BAG {
            put(&mut g, SLOT_CHARM, 1, 0);
        }
        assert!(apply_op(&mut g, GOP_OFF, a, 0, ANY, 0).is_err());
        // hero 4's weapon to hero 3 would send hero 3's to a full bag
        assert!(apply_op(&mut g, GOP_EQUIP, a, 3, ANY, 0).is_err());
        // a full bag: a drop becomes parts
        let n = g.n_items;
        let d = drop_piece(&mut g, SLOT_ARMOUR, 3, &mut Rng::new(1));
        assert_eq!((d.kind, g.n_items, g.parts[1]), (DK_PARTS, n, SCRAP_PARTS[3]));
    }

    #[test]
    fn upgrades_cost_a_part_and_the_sure_try_is_sure() {
        let mut g = empty();
        let id = put(&mut g, SLOT_WEAPON, 2, 0);
        assert!(begin_request(&mut g, GR_UP, id, 0, 999, 5).is_err()); // no part
        g.parts[0] = 200;
        assert!(begin_request(&mut g, GR_UP, id, 0, UP_ORE[2] - 1, 5).is_err());
        let mut worst = 0;
        for round in 0..200u32 {
            g.items[0].tier = 2;
            g.t3 = 0;
            let parts = g.parts[0].max(1);
            g.parts[0] = parts;
            assert_eq!(begin_request(&mut g, GR_UP, id, 0, 999, 5).unwrap(), UP_ORE[2]);
            assert!(begin_request(&mut g, GR_UP, id, 0, 999, 5).is_err()); // one at a time
            assert_eq!(g.parts[0], parts - 1);
            finish_request(&mut g, &mut Rng::new(round.wrapping_mul(2_654_435_761)), 5);
            assert_eq!(g.items[0].tier, 2 + g.res_ok);
            worst = worst.max(g.res_tries);
        }
        assert!(worst < UP_SURE[2]);
        g.items[0].tier = 2;
        g.parts[0] = 5;
        g.t3 = T3_WEEK;
        assert!(begin_request(&mut g, GR_UP, id, 0, 999, 5).is_err()); // the week's T3 upgrades are used
        assert!(begin_request(&mut g, GR_UP, id, 0, 999, 6).is_ok()); // a new week
    }

    #[test]
    fn a_reroll_waits_for_the_pick_and_the_30th_is_the_best() {
        let mut g = empty();
        let id = put(&mut g, SLOT_ARMOUR, 1, 0);
        let kind = g.items[0].kind;
        g.items[0].rolls = REROLL_SURE - 1;
        begin_request(&mut g, GR_ROLL, id, 1, 999, 0).unwrap();
        finish_request(&mut g, &mut Rng::new(3), 0);
        let x = g.items[0];
        assert_eq!((x.next_kind, x.next_step, x.rolls), (kind, SPECIAL_STEPS as u8 - 1, 0));
        assert!(begin_request(&mut g, GR_ROLL, id, 1, 999, 0).is_err());
        assert!(begin_request(&mut g, GR_UP, id, 0, 999, 0).is_err());
        apply_op(&mut g, GOP_PICK, id, 1, ANY, 0).unwrap();
        assert_eq!((g.items[0].step, g.items[0].flags & GF_NEXT), (SPECIAL_STEPS as u8 - 1, 0));
        assert!(apply_op(&mut g, GOP_PICK, id, 1, ANY, 0).is_err());
        let c = put(&mut g, SLOT_CHARM, 1, 0);
        assert!(begin_request(&mut g, GR_ROLL, c, 0, 999, 0).is_err()); // a charm has no special
    }

    #[test]
    fn drops_follow_the_table_and_the_sure_count() {
        // the F3 gift once, then nothing below F5
        let mut g = empty();
        climb_drops(&mut g, 4, 1, 1);
        assert_eq!((g.n_drops, g.drops[0].kind, g.drops[0].floor, g.gift), (1, DK_CHOICE, GIFT_FLOOR, 1));
        climb_drops(&mut g, 4, 2, 2);
        assert_eq!(g.n_drops, 0);
        // F5 alone: about half the climbs, a drop at least every 10th, weapons of T1 / T2
        let (mut got, mut dry, mut t2) = (0, 0, 0);
        for i in 0..4000u32 {
            g.n_items = 0;
            climb_drops(&mut g, 5, i.wrapping_mul(2_654_435_761), i);
            if g.n_drops == 1 {
                let d = g.drops[0];
                assert!(d.floor == 5 && d.kind == DK_ITEM && d.slot == SLOT_WEAPON && (d.tier == 1 || d.tier == 2));
                got += 1;
                t2 += (d.tier == 2) as u32;
                dry = 0;
            } else {
                dry += 1;
                assert!(dry < 10);
            }
        }
        assert!((2000..2500).contains(&got), "{got}");
        assert!((got * 13 / 100..got * 23 / 100).contains(&t2), "{t2} of {got}");
        // a full climb: four bosses, the F20 piece waits for a slot
        let mut g = empty();
        g.gift = 1;
        g.clears = [9, 9, 9, 2];
        climb_drops(&mut g, 20, 9, 9);
        assert_eq!(g.n_drops, 4);
        assert_eq!(g.drops.map(|d| d.tier), [1, 2, 2, 3, 0]);
        assert_eq!((g.drops[3].kind, g.clears), (DK_CHOICE, [0; 4]));
        let c = g.drops[3].id;
        begin_request(&mut g, GR_CHOOSE, c, SLOT_CHARM, 0, 0).unwrap();
        finish_request(&mut g, &mut Rng::new(5), 0);
        let last = g.items[g.n_items as usize - 1];
        assert_eq!((g.n_choices, last.slot, last.tier), (0, SLOT_CHARM, 3));
        // no room for another waiting piece: it comes as a piece of a rolled slot
        g.n_choices = CHOICES_MAX as u8;
        assert_eq!(drop_choice(&mut g, 2, &mut Rng::new(1)).kind, DK_ITEM);
    }

    #[test]
    fn kits_become_equipment_and_none_is_lost() {
        let (mut g, mut s) = (empty(), store());
        let owner = Pubkey::new_from_array([9; 32]);
        for (i, (tier, on, uses)) in [(2u8, 0u8, 20u8), (3, 1, 3), (1, 0, 1)].into_iter().enumerate() {
            s.kit[i] = store::KitRec { id: i as u16 + 1, tier, line: 10, uses, on, _p: [0; 2] };
        }
        s.n_kit = 3;
        convert_kits(&mut g, &mut s, &owner);
        assert_eq!((s.n_kit, g.n_items), (0, 6));
        // the worn T3 Kit first: weapon T3 + armour T2, still worn, bound, half its uses rounded up
        let (w, a) = (g.items[0], g.items[1]);
        assert_eq!((w.tier, w.on, w.left, a.tier, a.on), (3, 1, 2, 2, 1));
        assert!(w.flags & a.flags & GF_BOUND != 0);
        assert_eq!((g.items[2].tier, g.items[2].left, g.items[2].flags), (2, 10, 0));
        assert_eq!((g.items[4].tier, g.items[4].left), (1, 1));
        // no room: the Kit stays
        while bag_count(&g) < GEAR_BAG - 1 {
            put(&mut g, SLOT_CHARM, 1, 0);
        }
        s.kit[0] = store::KitRec { id: 9, tier: 2, line: 10, uses: 20, on: 0, _p: [0; 2] };
        s.n_kit = 1;
        convert_kits(&mut g, &mut s, &owner);
        assert_eq!(s.n_kit, 1);
    }
}
