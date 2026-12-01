# Shop UX (2026-12-01)

Design boards: "Before-shop", "Shop", "Shop-ux", "Day" on the owner's design canvas. Code: `src/web/app/ui.ts`
(`renderShop`, `buyOffer`, `sellSkill`, `shopKey`, `daySplashHTML`), `src/web/features/shop/{undo,buyMode,runPath}.ts`,
`src/web/styles/shop3.css` (loaded after `shop2.css`).

## Buying

- **One tap buys.** A tap anywhere on a card (not on its lock, chips or ⓘ) presses its price button. A new skill goes
  into the last free slot. Dragging a card into the list with a mouse still picks the spot. A long press (or a
  right-click) opens the detail sheet.
- **Undo, 4 s.** After a buy or a sell a toast says "ซื้อ X −4 · เลิกทำ". Undo restores the whole run from a JSON copy
  taken just before the action, so the full price comes back and the card or skill returns as it was.
  - Safe without sim changes: `buy` / `sell` roll no dice, and the server only re-checks the build when a fight
    starts (`src/server/game/validate.ts`), so a state from before a buy is a state the player could have had anyway.
  - It only works while the run is still exactly what the action left: any other action (reroll, lock, move,
    fight, another buy) drops it (`checkUndo` after each render).
  - Not in chain mode (`?chain=1`): the action is already queued for the on-chain program.
- **Setting "กดค้างเพื่อซื้อ / Hold to buy"** (🎚 panel, off by default, `mochi.holdBuy`) brings back the old
  press-and-hold (tap = details).
- **Question at run end:** the rating sheet asks "ซื้อของในร้านสะดวกไหม / Was buying easy?" (easy / okay / hard). The
  answer goes in the feedback text as `[buy: easy · tap]` (or `· hold`), so the admin page can compare the two modes
  without a server change.

## Phone held upright (`(max-aspect-ratio: 1/1) and (max-width: 640px)`)

One screen, top to bottom: one HUD row (hearts, day, wins, gold, give up), the run path (a dot per day: won / lost,
today big, relic days 2/4/6 with a gift, the crown at 10 wins, and the next special day), the stall with one
"ทำต่อ: …" line and a carousel (one big card, the neighbours peek in, dots and ‹ ›, a 44 px lock), the skills as a strip
of icons (tap = the full list as a bottom sheet), and a bottom bar: Reroll, a big Fight button with "แพ้ = −N เลือด",
home. The hero panel, the scout chip and the shop bunny are hidden there.

## Elsewhere

- **Day card:** the day-start overlay is a small card at the top (yesterday's result and the hearts it cost, gold
  earned, what is special today / tomorrow). It fades by itself after about 2 s, never blocks the shop, and a tap
  closes it.
- **Reordering:** while a skill is dragged, the list header shows the chains the new order would form (+, green)
  and break (−, red); the firing timeline already moved live.
- **Desktop keys** (badges on the cards and buttons, mouse only): 1-5 buy that card, R reroll, Space fight.
- **Rotate hint:** a small "หมุนจอ" chip under the header (not in the shop); ✕ hides it for good.
- The skills drawer no longer slides open after a buy (it covered the cards); the new icon pops in its tab.
