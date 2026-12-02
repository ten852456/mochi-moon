# Shop UX (2026-12-01)

Design boards: "Before-shop", "Shop", "Shop-ux", "Day" on the owner's design canvas. Code: `src/web/app/ui.ts`
(`renderShop`, `buyOffer`, `sellSkill`, `shopKey`, `daySplashHTML`), `src/web/features/shop/{undo,buyMode,runPath}.ts`,
`src/web/styles/shop3.css` (loaded after `shop2.css`).

## Buying

- **One tap buys.** A tap anywhere on a card (not on its lock, chips or ⓘ) presses its price button. A new skill goes
  into the last free slot. Dragging a card into the list with a mouse still picks the spot. A long press (or a
  right-click) opens the detail sheet.
- **A bought card leaves the shelf** and the cards after it close up, so the +1 slot and moon wish cards come forward
  (with 1 bought, all 6 cards fit one desktop page). The number keys follow the place on the shelf, counted again
  after every buy; `data-tip="s:i"` stays the run's own shop index. For 350 ms after a buy the shelf takes no other
  buy (`SHELF_SETTLE_MS`), so a double tap never buys the card that slid in under the finger.
- **Undo, 4 s.** After a buy or a sell a toast says "ซื้อ X −4 · เลิกทำ". Undo restores the whole run from a JSON copy
  taken just before the action, so the full price comes back and the card or skill returns as it was.
  - Safe without sim changes: `buy` / `sell` roll no dice, and the server only re-checks the build when a fight
    starts (`src/server/game/validate.ts`), so a state from before a buy is a state the player could have had anyway.
  - It only works while the run is still exactly what the action left: any other action (reroll, lock, move,
    fight, another buy) drops it (`checkUndo` after each render).
  - On wide screens it sits on the stall's awning: at the bottom centre it covered the bottom row's buy buttons.
  - Not in chain mode (`?chain=1`): the action is already queued for the on-chain program.
- **Setting "กดค้างเพื่อซื้อ / Hold to buy"** (🎚 panel, off by default, `mochi.holdBuy`) brings back the old
  press-and-hold (tap = details).
- **Question at run end:** the rating sheet asks "ซื้อของในร้านสะดวกไหม / Was buying easy?" (easy / okay / hard). The
  answer goes in the feedback text as `[buy: easy · tap]` (or `· hold`), so the admin page can compare the two modes
  without a server change.

## Phone held upright (`(max-aspect-ratio: 1/1) and (max-width: 640px)`)

One screen, top to bottom: one HUD row (hearts, day, wins, gold, give up), the run path (a dot per day: won / lost,
today big, relic days 2/4/6 with a gift, the crown at 10 wins, and the next special day), the stall with one
"ทำต่อ: …" line and a carousel (one big card, the neighbours peek in, dots and ‹ ›, a 44 px lock), the skills as a row
of round slots (below), and a bottom bar: Reroll, a big Fight button with "แพ้ = −N เลือด",
home. The hero panel, the scout chip and the shop bunny are hidden there.

### The build row (board Shop-ux frame 3, `features/shop/slotRow.ts`)

On the phone the skills are a row of round slots with thin gaps, the coin jar at the end and a "รายการ ▴" button
(the full list as a bottom sheet, for details). Touch only, with plain touch events:

- **Reorder:** drag a skill sideways (the row has `touch-action: none` and never scrolls, so the drag starts on the
  first move; the shop is one screen, so there is no page scroll to fight). The others slide over to show the spot.
- **Readout while dragging** (a panel above the row): the chains the new order forms (+, green) and breaks
  (−, red), and a one-line firing timeline (`miniTimelineHTML`, the same sim run as the list's timeline) that moves
  with the order.
- **Sell:** drop a skill on the jar (it shows "+N"; the readout shows the build without it). Undo as for any sell.
- **Buy into a spot:** hold a carousel card ~0.3 s to pick it up, then drop it on a gap (the gap opens with the
  card's icon and the readout shows the chains it would form). An upgrade card drops anywhere on the row. A quick
  swipe moves before the hold ends and stays a carousel swipe; a hold without moving opens the card's details.
  A tap still buys into the last slot. With "Hold to buy" on, cards are not picked up (holding buys).
- **Tap a skill:** its detail sheet.

Phones sideways keep the drawer with ⠿ grips. While a skill is dragged there, the coin jar moves to the top of the
screen (at the bottom of the short drawer, a downward reorder used to end on the jar and sell the skill).

## Elsewhere

- **Day card:** the day-start overlay is a small card at the top (yesterday's result and the hearts it cost, gold
  earned, what is special today / tomorrow). It fades by itself after about 2 s, never blocks the shop, and a tap
  closes it.
- **Reordering:** while a skill is dragged, the list header shows the chains the new order would form (+, green)
  and break (−, red); the firing timeline already moved live.
- **Desktop keys** (badges on the cards and buttons, mouse only): 1-5 buy the card at that place, R reroll, Space fight.
- **Rotate hint:** a small "หมุนจอ" chip under the header (not in the shop); ✕ hides it for good.
- The skills drawer no longer slides open after a buy (it covered the cards); the new icon pops in its tab.
