# End-to-end checks

Real-browser checks of the game, run before a release (and against staging after a deploy). Each script makes
players, runs and climbs, so run it on a **fresh local server** with an empty data folder, never on live data:

```bash
npm run build
PORT=18230 DATA_DIR=$(mktemp -d) ADMIN_TOKEN=<32+ random characters> npm start   # the admin API is off with a shorter token
```

Playwright is not a project dependency (keeps the image small). Install it once in a scratch folder and copy the
scripts next to it (they import `playwright` and `./lib.mjs`):

```bash
mkdir ../e2e-tools && cd ../e2e-tools && npm init -y && npm i playwright && npx playwright install chromium
cp ../mochi-moon/tests/e2e/*.mjs . && node e2e.mjs http://localhost:18230 ./e2e-out
```

Moon Points count only from `MOON_START` (server env; unset = off, the default until the owner sets it). The rank
checks follow what `/api/rank` says, so run `e2e.mjs` twice before a release: once as above (off) and once on a fresh
server with `MOON_START=2026-01-01` (on: the points table, the rank-up screen, the ladder).

Chromium is taken from `CHROME_PATH`, else `%LOCALAPPDATA%/ms-playwright/chromium-1248` when it is there, else Playwright's own install (Linux / macOS: `npx playwright install chromium` is enough). Exit code 0 = every check
passed; screenshots, `e2e.json` and the per-viewport totals go to the output folder / the console.

## `e2e.mjs`: the game

At 1280x720, 844x390 (touch) and 390x844 (touch). `VP=desktop,land,phone` picks viewports, `ONLY=<regex>` sections
(`api`, `first`, `town`, `run`, `ranks`, `tower`). One session = one new player; every section ends with "no page or
console errors" and "no failed requests" for what it did.

- **api**: version, bad ids rejected, every leaderboard tab, the rank table, scout, profile look, asset content types,
  path traversal, `/play`.
- **first**: a real first visit: the story start card, Watch (panels move on a tap, the prologue is marked seen), Skip
  → the guided tutorial → skip it → the ruined town (no map bubbles over ruins), the first-steps card asks for the
  repair → Repair (the server's lumber yard is Lv1) → a bubble over the repaired yard sends an idle hero. A second
  first visit: Skip on the start card goes straight to the guide. A third one repairs the mine first (the town's gift
  may go anywhere): the server has the mine at Lv1 and the lumber yard still a ruin, and the first quest ticks anyway.
- **town** (the town screen of PR #31): the top bar (resources, rank pill, restore strip, gear), the bottom nav with
  Play on upright phones / the big Play button on wider screens, the map zoom (− to the farthest view:
  the whole town clear of the screen's UI with the moon round it, a drag there, + to the closest), the restore milestones, the Today card (rows with
  buttons; Fill jobs sends the heroes), the glossary, the Idle card (every hero and its job), the folds on short
  screens, a map tap on the Hatchery (the odds) and on the Dressing Room (a look goes on the mirror, the Preview note,
  nothing is sent), the Hero Hall without the egg, the gear → header → settings (hold-to-buy switch, Send feedback:
  the form opens, says what goes with it and posts the screen, device class and build), TH / EN, mute, Heroes → the Hero Hall, the rank pill →
  leaderboard and back, Play → hero pick.
- **run**: hero pick (3 cards, the Ranked card's Moon Points table), the day card, the shop (feedback from the
  settings panel carries the run day and hero, reroll, one tap buys and
  Undo, hold-to-buy on: a tap does not buy and a hold does, the carousel swipe on upright phones, lock, sell from
  the skill sheet and Undo), the first fight (the arena's share of the screen, the HP bars on its top edge, live feed, speed, a status chip's explain card, Skip), the result (why
  you won / lost), relic days, last chance and marks as they come, the run end (reward, Play again starts the same hero in the day-1 shop). The desktop
  plays the whole run; the phones give up after the first relic day.
- **ranks**: a Ranked run (the server's offer) with one fight, given up; the run-end claim answer is stubbed with a
  step up, so the rank-up screen shows (tier, new checkpoint, frame) and closes; the leaderboard (Ranked tab with the
  points table, Today, Tower, the pinned own row), the profile (name card, ladder, stats, title picker, "no title"
  saved by the server).
- **tower**: the same player (it has a Hero Book now) opens the Tower from the nav; the vault answer
  gets 3 Saves so the Tower opens in the browser, the free taster climbs for real, and its first floor plays the
  zone intro (zone and boss named, Skip, remembered as seen). Then the result step, a floor's and an item's explain card
  (opens on tap, ✕ closes it), and back to the team.
- **The one-screen rule** is checked on every screen above at every viewport: the page never scrolls
  (`scrollHeight <= innerHeight + 2`, no sideways scroll); panels scroll inside.

## The other scripts (same setup)

- `e2e-corner.mjs`: the top-left corner on every screen goes back, at 1280x720, 1920x960 (the header shows) and an
  upright phone (`VP=desktop,tall,phone`): hero pick, shop, a fight's result and the leaderboard go to the town with
  the run kept (Play resumes it), the shop's top row fits with one way back on screen, and the town's logo opens the
  home page (the landing).
- `e2e-town-nav.mjs` (`VP=<regex>` picks sizes): the town's main buttons (Play · Arena, Tower, Heroes) at five upright
  phones (320x640 to 430x932), two sideways ones, an upright tablet and a PC, Thai and English: each inside the screen
  and over nothing (each other, the Today / Idle card, zoom, the tip), 44 px or more, Play the biggest, no word cut off,
  Tower left of Play and Heroes right of it; upright: the round Play on the screen's centre line, raised over the bar,
  saying what it plays (Arena / the run's day), Tower and Heroes at the same distance from it; the PC's row centred.
  Upright sizes again with a run open (Resume · Day 1) and with the Market open (the vault answer is patched).
- `e2e-guide.mjs`: plays the guided tutorial end to end at the three viewports and in English (click blocking, the
  server's training fight, "why you won"), skips it (button and Esc), the story before the guide, and the town map
  (tapping a building opens its window, a drag is not a tap, the window closes, tapping the selected arena enters
  it). `ONLY=<regex>` runs some parts.
- `e2e-retention.mjs` (`ADMIN_TOKEN=… node e2e-retention.mjs <baseUrl> <outDir>`; `VP=phone,desktop`): the usage
  events of a real first visit (story, guide, the first step, a Today row, a Casual run, a buy and Undo, the tab
  hidden, a visit "two days later"): every event the page sends carries the fields the admin page reads and only
  those, every batch is answered 200, and `/admin` → Retention shows the player in today's cohort, the First steps
  funnel, the quit point and the event log's size (screenshot `admin-retention.png`).
- `e2e-flow.mjs` (`ADMIN_TOKEN=… node e2e-flow.mjs <baseUrl> <outDir>`): first-session flow at the three viewports.
  The Today card's Tower row for a player whose Tower opened by a first Seal (given with the admin API): with under 3
  hero builds it says what a climb needs (n/3) and leads to the free floor, then to the Arena; with 3 builds it
  counts the climbs left. A Tower climb has Speed and Skip on the scene with its details drawer closed. And the screens' own feedback buttons: on a Tower climb and a fight while they play, on a
  fight's result where the header is folded away, and at the run end (on the screen, nothing over it, one tap opens
  the form, closing it leaves the game where it was). `VP=` picks viewports.
- `e2e-run-end.mjs`: the end-of-run screen in detail (won 10–2 and lost 7–5, TH / EN, three viewports, the staged
  reveal, tap to skip, reduced motion, records, share card, the one next-goal card right above "Play again", the
  button's hero and mode, Details folded and opened, Enter / R / a tap start the same hero in the day-1 shop, "Other
  hero" opens the pick, the rating sheet, which names the screen in words). The reward call is stubbed.
- `e2e-duel.mjs` (fresh server; `VP=phone,desk` = 390x844 and 1280x800, English): Moon Duel and the defense rematch.
  A player with a finished run and one saved build sees the Moon Duel row in Today (after the first steps), one tap
  fights today's duel in the fight scene, the result says what it paid (wood, the streak 1/7) and the server agrees;
  the row then says done with the streak and offers Practice, which pays nothing. Another player beats the saved
  build through the API: the "While you were away" card gets a Rematch button, the rematch plays and its button is
  gone after it. With no saved build (the duel answer is patched) the row says how to get one and leads to the
  Arena; a brand-new player has no row; a player with two saved builds gets the list to pick from. Every row, the
  list and the rematch line are checked to be inside the Today card, over nothing, with finger-sized buttons.
- `e2e-daily.mjs` (fresh server; `VP=phone,desk` = 390x844 and 1280x800, English): Moon Gift, the daily reward. A
  new player's Today card has the Moon Gift row (chest, dot, day 1/7, +40 wood, Claim); one tap opens the week
  window with day 1's stamp animation and what it paid, the wood is in the town, the window fits the screen, Escape
  closes it, the row turns done with tomorrow's gift; a second claim through the API is 409; after a reload it stays
  claimed and "see the week" opens the window with the countdown and no Claim button.
- `e2e-event-reward.mjs` (fresh server; `VP=phone,land,desk` = 390x844 Thai, 844x390 and 1280x800 English): the
  Daily Event reward on the town's event card: the row says what pays today (+20 stardust and the kind's badge), 7
  badges with today's kind marked and "0/7", inside Today, the page not scrolling; with the server's answer patched
  to "paid today, 3 badges" the row says the reward is in and 3 badges are lit. `AUDIT=1` runs `./audit.mjs`.
- `e2e-welcome.mjs` (fresh server started with `FARM_TIME_SCALE=3600`; `VP=phone,land,desk` = 390x844, 844x390 and
  1280x800, English, plus a Thai phone run): "Welcome back" and the near-goal bar. A player whose town worked while
  they were away 5 hours opens to one sheet (time away, what waits to be collected, the free ticket, today's Moon Gift;
  never what a full storage lost); its button collects it all and claims the gift (the gift window opens); a reload
  in the same session and 1 hour away show no sheet. The top bar has 1-3 goals (2 on 844x390) beside the restore
  button, inside the bar and clear of each other; the gift goal opens the gift window, the restore button the
  milestones. `AUDIT=1` also runs `./audit.mjs` (the in-page layout audit, kept next to the scripts outside the repo)
  over the sheet and the bar and fails on an overlap.
- `e2e-first-week.mjs` (fresh server with `FARM_TIME_SCALE=3600`, `TEST_TOOLS=on` and an `ADMIN_TOKEN`, which the
  script also needs; `VP=phone,land,desk`): a player past the First steps sees "The town's first week n/5" with its
  next goal and the bar leads with first-week goals; all 5 done gives one "The town is restored!" moment (title, play
  at your own pace) that a reload does not repeat; a collect past a 10th mastery level says so and the row shows ✦; a
  test player's Lv10 lumber yard says "5 more levels to ×2 + the gold look (Lv15)" and its four-digit resources stay
  clear of the goal bar. `AUDIT=1` runs `./audit.mjs`.
- `e2e-replay.mjs`: the next run in one tap, at 1280x800 (English), 844x390 and 390x844 (Thai): a new player's town
  has no shortcut; a finished Casual run's end screen reads result, earnings, one next goal, Play again, all on the
  first screen, and one tap lands in the day-1 shop with the same hero; the town's shortcut (beside Play on wide
  screens, the Today card's first row on upright phones) does the same and is hidden while a run is open; a hero that
  is no longer usable makes the button say so and open the hero pick; a Ranked run names the ticket on the button,
  and with no ticket left (the farm answer is patched) it says "Play again (Casual)" and starts a Casual run. The
  `replay_tap` and `next_goal_shown` events are read from what the page posts. `VP=desktop,land,phone` picks viewports.
- `e2e-day.mjs`: day-sized runs, at 1280x800 (English), 844x390 and 390x844 (Thai): a new Casual run's day card
  says once that the run can stop after any fight; the shop says "one fight, about N min"; "Pick for me" buys with
  today's gold, the undo toast takes all of it back, the first use explains itself; the day-1 fight (the desktop
  watches it at 1x and prints how long it took), "Leave for now" on the result goes to the town with the toast "Run
  saved · Day 2 waits for you" and the run untouched; after a reload the town's Day 2 card (the Today card's first
  row, the Play button on wide screens) carries this player's own measured minutes and a tap opens the day-2 shop of
  the same run, whose fight the server takes; a Ranked shop and the guided tutorial's shop have no "Pick for me".
- `e2e-sprint.mjs` (`VP=desktop,phone`): Moon Sprint, the 5-win Casual run, at 1280x800 (English) and 390x844
  (Thai): the hero pick's moon names the Sprint until the player chooses; a tap on it opens one card per mode
  ("Sprint · 5 wins · ~14 min", "Classic · 10 wins · ~25 min" with "Hero Book, crowns and Tower: Classic only", and
  Ranked); nothing overlaps with a card closed or open, and Ranked keeps the Casual run's size; a Sprint starts on the day-1 relic the server dealt, with 8 HP and
  9 gold, counts wins of 5 and asks 1 Lv3 for the ult's Lv2, and its run path ends in a bolt, not a crown; the
  whole run is played through the UI (Pick for me, Fight, Skip) and the server takes every fight and pays it as a
  Sprint (3 / 8 / 18 / 33 / 50 / 80 by wins, no flawless bonus); the end screen has no crown (a clear wears the
  bolt); "Play again" starts another Sprint with the same hero; a second player chooses Classic and starts as
  before (no day-1 relic, 16 HP, wins of 10, the first relic on day 2).
- `e2e-event.mjs` (`VP=desktop,phone`): the Daily Event, at 1280x800 (English) and 390x844 (Thai), for a player who
  finished a run before: the town's Today card starts with today's event and the time left; the Casual hero pick says
  it in one line (Ranked does not); a Casual run keeps it, the wide shop shows its chip (a tap says the effect) and
  the upright phone's HUD leaves it out; day 1 sends the event and the server fights under the same one.
  Every other script's player has Classic chosen (`lib.mjs` writes `mochi.rules`), so their Casual runs are the
  10-win ones they were written for.
  The `pick_for_me`, `run_leave` and `day_card_tap` events are read from what the page posts. `VP=` picks viewports.
- `e2e-net.mjs`: what the game says when the network lets it down, with stubbed replies at 390x844 and 1280x720 in
  Thai and English: a town that cannot be fetched (the message and Retry instead of an endless "Loading…", Retry
  loads it, a 429's reason in the player's language), `/api/fight` answering 429 (wait, not "refused this build") and
  400 (the build advice stays), a slow fight reply ("Finding an opponent…", `aria-busy`), the server down for a
  fight (a local AI, said at the start and on the result, and the run still goes on the next day), the run end after
  giving up (its title, the stardust before "Play again" on an upright screen, both on the first screen) and the
  leaderboard's first tab for a player with no Ranked run. `VP=desktop,phone` picks viewports.
- `e2e-run-carry.mjs` (`ADMIN_TOKEN=… node e2e-run-carry.mjs <baseUrl> <outDir>`, server started with
  `TEST_TOOLS=on`): a run in progress when the game moves to a new run version (`src/shared/runVersion.ts`). A real
  Ranked run with one fight is made an old-version one (in the browser and, with the test tool, on the server), the
  page reloaded: the note (TH / EN, three viewports, what happened and what the player keeps), the server (ticket
  back, the run in the records, no more fights, nothing paid twice) and the browser's storage. Also a run that had
  not fought yet (nothing spent), the server out of reach (told once, closed on a later visit), a day-1 fight
  whose answer never came back (closed from the server's record), two old runs waiting, a full browser storage, and a run of the current version (untouched).
- `e2e-defense.mjs` (fresh server; `VP=phone,desk`, 390x844 and 1280x800): "While you were away". Player A fights
  once in the browser and gives up: the run end has the one line "This build now defends the moon for you". Another
  player then fights day 1 through the API until it has met A's saved build. Back in the town A gets the card inside
  Today with the server's totals and the best moment (English and Thai); the card is inside Today and the screen,
  covers nothing, its close button is 44 px with nothing over it; it stays until closed, one tap closes it, the
  server then has nothing new, the browser sent `defense_card` shown / closed, and the next load has no card. A later
  result brings a card with the new results only. A brand-new player (a fight, no finished run) with results sees the
  first-steps card and no "While you were away".
- `e2e-keys.mjs`: keyboard-only play (`docs/design/KEYBOARD.md`): a whole run at 1280x720 by keys (Enter = Play,
  1-3 and Enter at the hero pick, M opens the mode moon and Esc closes it, digits to buy, the branch picker by 1 / 2 / → and Enter, Esc closes it, Space to
  fight and skip, Enter to go on and a held Enter that must not act twice, relics, the run end and play again), then
  an upright touch phone shows no key caps and the concede question answers Esc / Enter.
- `e2e-back.mjs`: the browser's Back and the focus of windows (`src/web/ui/layers.ts`) at 1280x720 and 390x844
  touch: every window (a building's, restore, settings, codex, How to play, glossary, rule slides, the skill sheet,
  the give-up question) opens with the focus inside, keeps Tab inside, closes on Back (`page.goBack`) and on Escape and
  gives the focus back; a window over a window closes one at a time; Back from the hero pick, the shop, a result and
  the leaderboard returns to the town and Play resumes the same run; Back mid-fight skips to the saved result; Back
  in the town leaves the page; a reload mid-run leaves no history entry behind. `VP=desktop,phone` picks viewports.
- `e2e-chain-switch.mjs` (`CHAIN_NET=1` lets the chain game reach Solana devnet; by default it is blocked): from the
  on-chain game back to the server game. A server player with a run in progress (and the old `mochi.serverGame` key)
  opens `?chain=1` with a stand-in Phantom; "Play without a wallet" lands in the server game with the same town and
  run, nothing of the chain loaded (no wallet code, no Solana request, the wallet not asked), and a plain `/play` and
  a reload stay there; the server takes the run's next fight; a run in the chain game's storage never shows in the
  server game; the chain game's settings panel and 🔗 settings both lead back; `?chain=1` opens the chain game again.
- `e2e-perf.mjs`: the graphics tiers (auto pick per device, the settings buttons, 30 fps cap and 1.5x canvas on low,
  CSS layers, the watchdog).
- `e2e-tap-budget.mjs` (`DAYS=4 RATE=4 BUDGET=100 VP=phone|desktop node e2e-tap-budget.mjs <baseUrl> <outDir>`): how long
  each tap blocks the page on an upright phone with a 4x slower CPU (the longest `longtask` after the tap; its frame
  is printed too): buy, reroll, lock / unlock, the skill list, Fight, the result opening (Skip) and Next, over DAYS
  days of a Classic run. Lock, unlock and the list must stay within BUDGET (100 ms); buy, reroll, Fight, the result
  and Next are not within it yet and are held to guard bounds (median and worst) so they cannot get worse unseen.
- `e2e-fight-soak.mjs` (`FIGHTS=12 VP=phone|desktop node e2e-fight-soak.mjs <baseUrl> <outDir>`): the "it freezes
  while playing" check (2026-12-11). One player plays Arena fights back to back and watches each to its end at x1 /
  x2 / x3, by default on an upright phone with a 4x slower CPU. After every fight: GC, then the JS heap, DOM nodes,
  event listeners, textures and the fight scene's objects; all must stay flat from fight 3 to the last. While a fight
  plays only the fight scene runs, the night sky behind it is still, and the fight steps at 60 fps at most. Long
  frames per fight are printed (not checked: they depend on the machine).
- `e2e-soak.mjs` (`FIGHTS=25 ADMIN_TOKEN=… node e2e-soak.mjs <baseUrl> <outDir>`): one player plays Arena fights
  back to back and after each one the script logs the game's texture count, how many of them are hero looks
  (`__perf()`) and the JS heap after a forced GC (`soak.json`); the hero-look textures must stay bounded (chibi.ts
  keeps what is on screen plus 6 looks). Then the page is hidden like a phone going to its home screen: one
  frame-time summary per scene must be sent, reach the admin overview and show on `/admin` (screenshot).
- `landing-measure.mjs` (`node landing-measure.mjs <baseUrl> <label>`): one run of the landing page's measure
  (docs/design/LANDING.md: paints, long tasks, layout shift, transfer, page height, scroll frames) as one JSON line;
  compare two builds by alternating runs and taking medians.
- `e2e-site.mjs` (`ADMIN_TOKEN=… node e2e-site.mjs <baseUrl> <outDir>`): the landing page (Play on the first
  screen at four sizes, the night pattern, no game code or YouTube before a tap, reduced motion), old `/?replay=` links,
  TH / EN, waitlist, feedback, Play → `/play`, a script error thrown in the game (reported once per message, compact,
  no query string or player id) and found in `/admin` → Errors as one group, the same from the landing page, the wiki,
  the playtest guide and `/admin` with their page tag (the landing page fetches the reporter only on its first error), `/admin` and the waitlist / feedback /
  client error / events / admin API rules (sizes, cleaning, limits). It
  signs up test entries and trips the admin lockout: run it on its own fresh server, and before `npm run security`.
- `text-size.mjs` (`ADMIN_TOKEN=… node text-size.mjs <baseUrl> <outDir>`, server with `TEST_TOOLS=on`): how big the
  canvas text really is on screen, in CSS px, at the three viewports with "Large text" off and on: the town (as it
  opens and at the farthest zoom), a fight and a Tower climb (in a room and in the whole-tower view). It reads
  `window.__sceneText()` (`src/web/app/textProbe.ts`), writes the table to `text-size.md`, and fails when a text is
  under 11 px (`FLOOR=<px>`, `FLOOR=0` only measures) or two standing canvas texts overlap. `ONLY=town|fight|tower`,
  `BIG=0,1`.

Each script makes many new players from one IP and the server allows 30 new towns per IP per hour, so give every
script its own fresh server. On Windows, node sometimes ends a finished script with a libuv assertion (exit code
127 after "ALL OK" / "N/N passed"): the checks are done, the exit code is not theirs.

`lib.mjs` holds the shared helpers (sessions with pre-set localStorage keys, taps that are real touch taps on touch
screens, the one-screen check, the summary).

## `e2e-onboard.mjs`: the on-chain game's first visit

The landing page's Play buttons (all `/play/?chain=1`), the Knight demo played to its fall (skill picks, the red
danger layer, the grey scene, "The Knight has fallen"), the story after it, the wallet choice (Email or Google with a
Privy app id, Phantom), the game's own email card (opened and cancelled: no code is sent), a returning visitor
(straight to the wallet choice), "Already playing?" (skips the demo), the wallet choice on an upright phone, and no
secret key in localStorage. No wallet logs in and nothing is signed; the page reads devnet like any visitor
(`CHAIN_NET=0` blocks Solana and the TEE). `npm run predeploy` runs it (stage `browser`) when `E2E_TOOLS` names the
scratch folder with Playwright.

## Before an on-chain deploy: `npm run predeploy`

`tools/predeploy.ts` runs every check above that applies to the chain game, in stages (`--only` / `--skip`): code
(typecheck, lint, tests, facts, build), server (the CI's API checks on fresh servers, ports 18760-18765), engine (TS →
Rust parity, `cargo test -p mochi-game`; `CARGO=wsl` for WSL), config (chain.json on devnet only, versions agree,
the landing's Play, no key material in the build or the repo), devnet (read only: genesis, program and upgrade
authority, room for a new build with `--so <file>`, the TEE's copy of the code, the Config's season and its versions,
delegated accounts, pool shards and free seats), browser (this folder's `e2e-onboard.mjs`) and, only when asked
(`--local`), the local-validator suites of `onchain/README.md`. It sends no transaction. A report goes to
`$OUT/report.md` (default `<tmp>/mochi-predeploy`); exit code 1 when a check fails.
