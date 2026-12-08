# Keyboard play

Decided 2026-12-02 (owner: "pressing a key should let me pick a branch, and after a fight ends I should be able to
press a key for the next fight"). A desktop player can play a whole run, start to finish, without the mouse, and
always sees which key does what.

## How it works (`src/web/ui/hotkeys.ts`)

Screens do not write key handlers; they mark buttons:

| Attribute | Meaning |
|---|---|
| `data-key="Enter Space"` | those keys press the button (a `click()`, so the same code as a tap runs) |
| `data-key-focus="1 a ArrowLeft"` | those keys move the focus to it (pick first, then Enter presses it) |
| `data-key-autofocus` | takes the focus when it appears (the branch picker highlights branch A) |
| `data-key-cap="⏎"` | the cap to show (default: the first key); alone it is only a hint for a key handled elsewhere |

Key names are physical for letters and digits (`e.code`: the Thai layout's "พ" key is still R), else `e.key`
(`Enter`, `Escape`, `ArrowLeft`), and `Space`. A `MutationObserver` on `#panel` adds a `<kbd class="kb-hint">` cap to
every marked button; the caps show only under `(hover: hover) and (pointer: fine)` (`styles/keys.css`,
`styles/shop3.css`), never on touch.

Rules, in the one window listener (registered first in `startUI`, so a key that acts is not seen by the older
listeners: `shopKey`, `overKey`):

- never while typing (input, textarea, select, contenteditable) or with Ctrl / Meta / Alt;
- not while an overlay with its own keys is open (story, guide, help, rule slides, release notes, sound panel,
  feedback, rank-up);
- Enter / Space on a focused button are left to the browser (it presses that button), in the header too;
- a window inside the panel (`.modal`, `.concede-box`, `[data-key-layer]`) owns the keys: only its buttons answer;
  the day card is a soft layer (its keys win, the shop under it still gets the rest);
- when several buttons match, the last in page order wins (a window or a later panel sits on top);
- one action per press: the key that acted is swallowed until it is let go, and `e.repeat` never presses (a held
  key never spends gold or starts a fight, and Enter that closes the result never also acts on the next screen).

## Windows: Escape, Back and the focus

`ui/layers.ts` keeps one stack of the open windows (a building's window, the skill tree and sheet, the branch picker,
the give-up question, the opened hero card, the codex, settings, help, the rule slides, the glossary, What's new, the
rating sheet, rank-up, the hatch card). Its listener runs before the hotkeys:

- Escape closes the top window only (a held Escape closes one); the phone's Back does the same, because every open
  window is one history entry. With no window open, Back from any screen but the town goes to the town, Back in a
  fight skips to its result, and Back in the town leaves the page;
- a window takes the focus when it opens (its `data-key-autofocus` button, else the window itself, so Enter / Space
  still go to its marked buttons) and Tab stays inside it;
- closing gives the focus back to what opened it. One exception keeps the keys above working: on a desktop, a window
  opened with the mouse leaves the focus alone (a focused button would take Enter / Space from the screen);
- a window drawn by `render()` is listed in `syncWindows()` (`app/ui.ts`); one with its own DOM calls
  `openLayer(el, close)` and then the function it returns when it has closed.

## The key map

| Screen | Keys |
|---|---|
| Town | Enter = Play (the big button, or Enter the Arena in its window), T Tower, H Heroes, M Market, Esc closes a window |
| Hero pick | 1-3 open a hero (Start takes the focus), Enter = Start / Continue, C Casual, R Ranked, Esc = other heroes / back to town |
| Day card | Enter / Space / Esc close it |
| Shop | 1-5 buy the card at that place (counted again after every buy; a two-branch upgrade opens the picker), S +1 slot, W moon wish, R reroll, Space fight |
| Branch picker | 1 / 2, A / B or ← / → highlight a branch, Enter takes it, Esc closes |
| Fight | Space / Enter skip to the result |
| Result | Enter / Space = next day (or the run end) |
| Relic | 1-3 take, R reroll, X skip |
| Last chance | 1-3 |
| Mark | 1-9 the skill, X skip |
| Concede question | Enter = give up, Esc = keep playing |
| Run end | Enter / Space / Esc skip the reveal, Enter / R play again |
| Tower | Enter counted climb, P practice, A auto team; Enter on a focused item, stat or floor opens its card, Esc closes the card first; in the climb Space skip, Enter / Esc to the result; result Enter = back to the team |
| Replay end | Enter leave, R watch again |

Slot reordering stays mouse / touch (drag) or the skill sheet's buttons (Tab to them).

## Checks

`tests/e2e/e2e-keys.mjs` plays a run at 1280x720 by keys only (Play, pick, buy with digits, the branch picker by
keys, Space to fight and skip, Enter to go on, a held Enter, relics, the run end, play again) and checks that an
upright touch phone shows no caps and that the concede question answers Enter / Esc. `tests/e2e/e2e-back.mjs` checks
the windows (focus in, Tab inside, Back and Escape close, focus back) and Back between screens.
