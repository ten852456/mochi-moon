# Coming back: "Welcome back", the near-goal bar, duel days

Owner, 2026-12-12, after reading player feedback on r/incremental_games (what makes people come back to an idle game
and what makes them quit) and the proposal built from it. Built on `feat/town-welcome-goals` (server game, client
only but for the duel count; no sim rule, no `SIM_VERSION` change).

## What the players said, and what we take

| Feedback | In Mochi Moon |
|---|---|
| Offline earnings feel like a gift; a login streak that resets feels like a debt, and the day it breaks is the day people uninstall | The Moon Gift already never resets (`daily-reward.md`). The Moon Duel's 🔥 streak did: it is now a count of duel days that a missed day only pauses. A "Welcome back" sheet shows the town's offline work as a gift |
| What brings people back is an unfinished thing they can see: the 1-3 goals closest to done, always on screen | The near-goal bar in the town's top bar, in place of the restore strip (whose % went to a small button) |
| Events with miss-it-and-lose-it rewards feel like FOMO | Daily Event reward: a second pull request (non-exclusive stardust, badges that never reset) |
| Don't force check-ins every 30 minutes | Unchanged here. The real debt left is the storage that stops when full (12 h at Lv1); changing it is a sim + Rust change, not now (owner) |

## "Welcome back" (`src/web/features/town/welcomeBack.ts`)

- **When:** the first town draw of a session that follows at least 2 hours away (`WELCOME_AWAY_MS`), once per
  session, and only when there is something to tell. The time away is this browser's (`app/retention.ts`: a session
  starts after 30 minutes away; `sessionAway()`). It waits for the farm view fetched in this session (the server's
  numbers of now) and for today's Moon Gift (or 4 seconds), and for the screen to be free: no window open, not before
  a new player's first run, not in chain mode. A tab left open and picked up later starts a session too: the town is
  fetched again (`onNewSession`) and the sheet comes then.
- **What it says:** "You were away 14 h · 3 heroes kept working", big tiles for what waits to be collected (wood,
  ore, crystal), then a line each for eggs that hatched, the free Ranked tickets, today's Moon Gift and what the saved
  builds did (the defense card's totals; the card itself stays in Today with its rematches). It never says what a
  full storage lost: only, small, how long the first landmark to fill holds and which level holds longer.
- **One button:** "Collect all + claim the gift" collects (the same `collect` op as Today's row) and then claims the
  Moon Gift, whose window opens with its stamp. "Later" / ✕ / Escape / a tap outside close it.
- **Events:** `welcome_back` with `act` show / collect / close and `n` = whole hours away.

![Welcome back on a phone (Thai)](img/retention-welcome-phone.webp)

## The near-goal bar (`goalPick.ts` picks, `townHud.ts` draws)

- **Goals** (one per kind, the closest of each), all from numbers the town already has:
  - a landmark's next level or a ruin's repair: done = the weighted share of its cost in the bank plus what waits to
    be collected (crystal ×40, ore ×1.5: the monument's weights). The chip shows the short part ("ore 70/100");
    enough only with what waits → "Collect, then ready" and the tap collects. A calamity-damaged or maxed landmark is
    left out (the damaged one has its own Repair in its window);
  - the Moon Gift: today's gift waits (ready), else the weekly chest (claims this week of the track / 7);
  - the next hero to adopt (stardust and crystal);
  - the egg closest to hatching.
- **Order:** ready goals first (one tap does it), then the most done; a goal at 0% is not shown; at most 3 (2 on a
  short sideways screen).
- **A tap:** the landmark's window, the gift window, the Hero Hall or the Hatchery (event `goal_tap`, `kind`).
- **The restore %** (owner: into its window, the bar takes its place): a small "Town 5%" button at the bar's end opens
  the milestones window, which now also says the newbie / season output boost.
- **Layout:** upright phones: the second band of the top bar (50 px: a goal is 44 px on a touch screen and must not
  touch the gear), the rank pill there keeps its trophy and moon (its name is in its label). Wide screens: in the top
  bar between the rank pill and the gear. `tests/goals-check.ts` checks the picking; `e2e-welcome.mjs` the layout at
  390x844, 844x390 and 1280x800 (with the in-page audit: nothing overlaps or touches).

![The bar on a phone (Thai)](img/retention-goals-phone.webp) ![The bar on a sideways phone](img/retention-goals-land.webp)

![The bar on PC](img/retention-goals-pc.webp)

## Moon Duel: duel days instead of a streak (`routes/duel.ts`, `duelCard.ts`)

The day's counted duel adds one to `streak` (the field keeps its name) and a missed day takes nothing away. The row
shows "⭐ 3/7" with the current week of pips (day 8 lights 1 of the next 7) and the total in words past the first
week. A record from before keeps the days in a row it had and goes on from there. Nothing is paid for the count.

## Not in this change

- Daily Event reward (+20 stardust for the first 3+ win Casual / Sprint run of the day, event badges that never
  reset): the next pull request.
- The storage that stops when full (sim + Rust): not now (owner).
- A first-week ending, bigger steps for small upgrades (Lv4, mastery): proposals only.
