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

## The town's first week (`src/web/features/tutorial/firstWeek.ts`)

Owner, 2026-12-12 (second round): give the first week its own small ending; the long tail is optional.

- **After the First steps** the same card shows "The town's first week n/5", one goal at a time with a Go button
  and 5 dots: repair all 3 landmarks · a landmark at Lv3 · hatch the first egg · win all 5 in a Moon Sprint or 7+ in
  a Classic run · open the first Moon Gift chest (7 claims). Goals done once stay done (kept in the browser).
- **The near-goal bar** takes these goals right after the ready ones (one tap does it) while the week is open
  (`pickGoals(…, first)`); a first-week chest hides the bar's own weekly chest goal.
- **All 5 done:** one moment, "The town is restored!": the title **Moon Town Restorer** (ผู้ฟื้นฟูเมืองจันทรา), "play
  at your own pace from here" and what the welcome gift is doing. Once per browser. The server decides the title
  from its own records (`server/game/rank.ts townWeekDone`: the farm's levels and looks, the Moon Gift claims, the
  finished runs); it is before every rank and Tower title in `TITLES`, so it never replaces a rank or Tower title as the one shown by default.
- **The welcome gift:** the newbie boost (×2 on day 0, fading over 7 days) is called a welcome gift in the restore
  window, and once it is over a town that had it gets one note: "Your welcome gift is complete: the town keeps its
  own pace". No silent drop.

## Bigger steps, said bigger (display only)

- **Worker mastery** (`farmUI.ts masteryHTML / masteryUps`): a worker's row shows one ✦ per 10 levels ("✦2 mastery
  28"; its title says the +28% and the next ✦), and a collect that takes a worker past a 10th level says so ("Knight
  reached mastery 28 at the Lumber Yard! +28% output there"). The rule is still +1% a level (`sim/farm.ts`).
- **Landmarks past Lv5** (`farmUI.ts nextStepText`): the upgrade line says the step it leads to: "5 more levels to ×2
  + the gold look (Lv15) · now ×1.75", and on the 10th level "Lv15: output ×2 + the gold look!". The +15% a level is
  unchanged.
- **Wide top bar:** the resources keep their width; the goal bar takes what is left.

## Not in this change

- Daily Event reward (+20 stardust for the first 3+ win Casual / Sprint run of the day, event badges that never
  reset): the next pull request.
- The storage that stops when full (sim + Rust): not now (owner).
- Lv4's extra job slot and merging the Day card into the Moon Gift (sim + Rust): not now (owner).

![First week on a phone (Thai)](img/first-week-phone.webp) ![The town is restored (Thai)](img/first-week-done-phone.webp)

![Mastery ✦ on a phone](img/mastery-phone.webp) ![The next big step past Lv5 (PC)](img/upgrade-next-step-pc.webp)
