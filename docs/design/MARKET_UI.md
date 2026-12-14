# Moon Market screen (2026-12-10)

Owner (2026-12-09): "Market = a proper market UI: what can be traded, search, filters, categories, prices."
Server game first (`/play?chain=0`, `MOON_MARKET=on`). Code: `src/web/features/market/marketUI.ts`,
`src/server/routes/market.ts`, look in `src/web/styles/market.css`.

## What the market trades today (code is the truth)

| Category | Products (one order book each) | Bots quote? |
|---|---|---|
| Materials | Moonstone (tradable pieces from Tower F20) | yes: buy and sell |
| Seals | C Seal of a line and roll 7-10 (`seal:<line>:<roll>`), Bright Seal (`bright:<line>`, one of a kind) | C yes, Bright no |
| Equipment | Tower equipment T2-T3 never worn or upgraded (`gear:<slot>:<tier>:<special>`, TOWER_GEAR=on) — or Kit T2 / T3 when equipment is off | no (players only) / Kit yes |

Money is test money in cents (`$`), never real money; chain mode shows stardust (`unit: 'stardust'`). The seller pays
a 10% fee (burned). Bots buy at reference × 0.85 and sell at × 1.15, so "Sell now" always works for bot products. Up
to 10 listings per player. Market items work only in the Tower, never in the Arena.

## What other games do

- **Albion Online** ([wiki](https://wiki.albiononline.com/wiki/Marketplace),
  [UI guide](https://forum.albiononline.com/index.php/Thread/95131-Marketplace-UI-Guide/)): tabs Buy / Sell / Create
  Buy Order / My Orders; search box top-left; filters in a fixed order Category → Subcategory → Tier → Enchantment →
  Quality with one "Reset filters"; Buy opens a details window (order book, history) instead of buying at once; Sell
  has "Sell instantly" (to the best buy order) and "Sell order" (shows fee and tax before confirming).
- **Lost Ark** ([market guide](https://guides.gamepressure.com/lost-ark/guide.asp?ID=63370)): category tabs on the
  left plus a name search; columns Avg. day price / Recent price / Lowest price; pin items of interest; "My
  Transactions" with a cap of 10 listings.
- **Axie marketplace / Magic Eden** ([Axie guide](https://blog.astraguild.io/axie-infinity/how-to-choose-the-best-axies-in-the-marketplace/)):
  tabs by item kind; every card shows the lowest price and "N for sale"; sort Lowest price / Highest / Latest; filters
  live in a drawer on phones; price in the token with its icon, big.
- **Lantern Pass** (memory note, 2026-12-07): parchment panels, one clear number per tile, every locked thing says how
  to unlock it.

## What we take

1. **Three tabs** like Albion: **Buy** · **Sell** · **My listings (n/10)**. One job per tab, short lists on a phone.
2. **Category chips** (All / Materials / Seals / Equipment or Kit) with counts, a **search box** (name, line, effect),
   and a compact filter row: **rarity**, **best offer from** (players / bots: "Buy" always takes the cheapest offer, so the filter is on who sells it at that price; a player listing undercut by a bot shows as "N listed" on the bot's row), **max price**, **sort** (cheapest, priciest,
   newest listing, most listed). "Reset" appears when any filter is on.
3. **Price first**: every row ends in one big price with the currency icon, and under the name "N listed · from a
   player/bot". Rarity is a coloured chip (Common / Rare / Unique) so the eye finds the good stuff.
4. **Detail sheet** (tap a row): what the item does, the price facts (best offer, reference, last trade, the 5
   cheapest listings, recent trades) and the action. Nothing is bought from the list directly.
5. **Confirm every money step** on the sheet: Buy shows "Balance after"; List shows price → fee → you get, with a
   suggested price (just under the cheapest listing, or the reference); Sell now shows what you get after the fee.
6. **Empty states** that say what to do: nothing for sale, nothing matches (Reset filters), nothing to sell (where to
   get it), no listings (go to Sell).

## What we skip (for now) and why

- Buy orders (Albion "Create Buy Order"): the bots already are the buy side; a second order book doubles the rules.
- Price charts / pinned favourites: few products and few trades in a playtest; the recent-trades line is enough.
- Bundles / quantity: every product is one piece (Moonstone is sold one at a time already).
- Server-side search or paging: the market has tens of products, so the client filters what `GET /api/market`
  sends. The server only adds a few read-only facts per product: `t` (newest listing), `asks` (5 cheapest listing
  prices) and `recent` (last 5 trade prices). No new write path, so the security checks stay as they are.

## Plan

- `marketUI.ts`: view state (tab, category, search, filters, sort, open item, confirm step) kept in the module, so a
  re-render keeps it; search and max price filter the rows in place (no re-render, the text box keeps focus).
- Keyboard: tabs B/S/L, `/` focuses search, Esc closes the sheet (then the window). Phone: chips and filters wrap,
  the sheet replaces the list inside the window (no window on a window).
- Prices typed in money units ($0.25 / whole stardust), not cents.
