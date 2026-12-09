//! The Moon Market on chain (stage 4, owner 2026-12-03: players trade with each other, paid in stardust, no bots, no
//! SOL). Tradable items only (vault.ts): tradable Moonstone (one a listing), C Seals that may trade, unworn Kit T2+.
//! Listings live in public market shards (["market", shard], MARKET_SHARDS of them, made once and delegated: an
//! account cannot be made on the TEE, so a listing is a slot in a shard). The item leaves the seller's store when it is
//! listed; a buyer pays stardust from their Profile, the seller's Profile gets the price less the 10% fee (burned) in
//! the same transaction, the item goes into the buyer's store. Market items work only in the Tower (Arena equality).
use crate::*;

pub const MARKET_MAGIC: u32 = 0x4D4D_4B31; // "MMK1"
pub const MARKET_SHARDS: u16 = 4;
pub const SLOTS: usize = 150;
pub const LISTINGS_PER_PLAYER: usize = 10;
pub const PRICE_MAX: u32 = 100_000;
/// the seller pays 10% (burned)
pub const FEE_PCT: u32 = 10;

pub const LK_EMPTY: u8 = 0;
pub const LK_MOON: u8 = 1;
pub const LK_SEAL: u8 = 2;
pub const LK_KIT: u8 = 3;

/// a listing: kind 0 = empty slot; item = the SealRec / KitRec bytes (store.rs)
#[zero_copy]
#[derive(Default)]
pub struct Listing {
    /// unix seconds
    pub t: u32,
    /// the slot's listing number (a buy / cancel names it: a reused slot is another listing)
    pub nonce: u32,
    /// stardust
    pub price: u32,
    pub kind: u8,
    pub _p: [u8; 3],
    pub seller: Pubkey,
    pub item: [u8; 16],
}
#[account(zero_copy)]
pub struct MarketShard {
    pub magic: u32,
    pub shard: u16,
    pub _r: u16,
    pub next: u32,
    pub _r2: u32,
    pub slots: [Listing; SLOTS],
}
const _: () = assert!(8 + core::mem::size_of::<MarketShard>() <= 10_240 && core::mem::size_of::<Listing>() == 64);

fn shard_mut<'a>(m: &'a AccountLoader<MarketShard>) -> Result<core::cell::RefMut<'a, MarketShard>> {
    let s = m.load_mut()?;
    require!(s.magic == MARKET_MAGIC && s.shard < MARKET_SHARDS, GameError::BadAccount);
    Ok(s)
}

pub fn do_init_market(ctx: Context<InitMarket>, shard: u16) -> Result<()> {
    require!(shard < MARKET_SHARDS, GameError::BadArgs);
    prefund(&ctx.accounts.payer, &ctx.accounts.market.to_account_info(), &ctx.accounts.system_program, 0)?;
    let mut m = ctx.accounts.market.load_init()?;
    m.magic = MARKET_MAGIC;
    m.shard = shard;
    Ok(())
}

pub fn do_list(ctx: Context<MarketSell>, kind: u8, id: u16, price: u32) -> Result<()> {
    let a = &ctx.accounts;
    require!((1..=PRICE_MAX).contains(&price), GameError::BadArgs);
    let mut t = a.tower.load_mut()?;
    climb::tower_signer(&t, &a.signer)?;
    // nothing leaves the store while a counted climb is locked: the climb keeps its gear's bonus and wears it at the
    // end (store.rs wear skips an item that is gone), so a Kit sold mid-climb would give its bonus for free
    require!(t.state == climb::TS_IDLE || t.state == climb::TS_DONE, GameError::FightInProgress);
    let mut m = shard_mut(&a.market)?;
    let seller = t.owner;
    require!(m.slots.iter().filter(|l| l.kind != LK_EMPTY && l.seller == seller).count() < LISTINGS_PER_PLAYER, GameError::StoreFull);
    let k = m.slots.iter().position(|l| l.kind == LK_EMPTY).ok_or(GameError::StoreFull)?;
    let item = store::take_tradable(&mut t.store, kind, id)?;
    m.next = m.next.wrapping_add(1);
    let nonce = m.next;
    m.slots[k] = Listing { t: Clock::get()?.unix_timestamp as u32, nonce, price, kind, _p: [0; 3], seller, item };
    msg!("market: listed {}:{}:{} for {}", m.shard, k, nonce, price);
    Ok(())
}

pub fn do_cancel(ctx: Context<MarketSell>, slot: u16, nonce: u32) -> Result<()> {
    let a = &ctx.accounts;
    let mut t = a.tower.load_mut()?;
    climb::tower_signer(&t, &a.signer)?;
    let mut m = shard_mut(&a.market)?;
    let k = slot as usize;
    require!(k < SLOTS && m.slots[k].kind != LK_EMPTY && m.slots[k].nonce == nonce, GameError::ListingGone);
    require_keys_eq!(m.slots[k].seller, t.owner, GameError::NotOwner);
    let l = m.slots[k];
    store::put_item(&mut t.store, l.kind, &l.item)?;
    m.slots[k] = Listing::default();
    Ok(())
}

pub fn do_buy(ctx: Context<MarketBuy>, slot: u16, nonce: u32, max: u32) -> Result<()> {
    let a = &ctx.accounts;
    let mut t = a.tower.load_mut()?;
    // the wallet itself, never the session key: a copied session key could otherwise buy its holder's own overpriced
    // listing and move up to PRICE_MAX stardust a listing out of this Profile
    climb::check_tower(&t)?;
    require_keys_eq!(a.signer.key(), t.owner, GameError::NotOwner);
    let mut m = shard_mut(&a.market)?;
    let k = slot as usize;
    require!(k < SLOTS && m.slots[k].kind != LK_EMPTY && m.slots[k].nonce == nonce && m.slots[k].price <= max, GameError::ListingGone);
    let l = m.slots[k];
    require!(l.seller != t.owner, GameError::BadArgs);
    // the two Profiles: the buyer's (the Tower owner's) and the seller's (["profile", seller])
    require_keys_neq!(a.profile.key(), a.seller_profile.key(), GameError::BadAccount);
    let (want, _) = Pubkey::find_program_address(&[b"profile", l.seller.as_ref()], &crate::ID);
    require_keys_eq!(a.seller_profile.key(), want, GameError::BadAccount);
    let mut p = a.profile.load_mut()?;
    town::check_profile_of(&p, &t.owner)?;
    let mut sp = a.seller_profile.load_mut()?;
    town::check_profile_of(&sp, &l.seller)?;
    let price = l.price as i64;
    require!(p.stardust >= price, GameError::NotEnough);
    store::put_item(&mut t.store, l.kind, &l.item)?;
    p.stardust -= price;
    sp.stardust += price - price * FEE_PCT as i64 / 100;
    m.slots[k] = Listing::default();
    msg!("market: bought {}:{}:{} for {}", m.shard, k, nonce, price);
    Ok(())
}

#[derive(Accounts)]
#[instruction(shard: u16)]
pub struct InitMarket<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = 8 + core::mem::size_of::<MarketShard>(), seeds = [b"market".as_ref(), &shard.to_le_bytes()], bump)]
    pub market: AccountLoader<'info, MarketShard>,
    pub system_program: Program<'info, System>,
}

/// list / cancel: owner or session key, their Tower (the store), a market shard
#[derive(Accounts)]
pub struct MarketSell<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub tower: AccountLoader<'info, Tower>,
    #[account(mut)]
    pub market: AccountLoader<'info, MarketShard>,
}

#[derive(Accounts)]
pub struct MarketBuy<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub tower: AccountLoader<'info, Tower>,
    /// the buyer's Profile (pays)
    #[account(mut)]
    pub profile: AccountLoader<'info, Profile>,
    #[account(mut)]
    pub market: AccountLoader<'info, MarketShard>,
    /// the seller's Profile (gets the price less the fee)
    #[account(mut)]
    pub seller_profile: AccountLoader<'info, Profile>,
}
