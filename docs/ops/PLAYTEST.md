# Playtests

Two parts: the **v5.1 playtest server** settings, then the **first public round** (strangers invited to play and
give feedback: checklist, invites, what to watch, how to triage). Testers read `/playtest` (what to try, how
to send feedback, known issues; `src/web/playtest/playtest.ts`), not this file.

## v5.1 playtest server

How to run the v5.1 prototype for the playtest (build plan tasks 18 and 19; design: claude.ai doc "v5.1 Core loop",
"First playable prototype" and "Playtest plan"). The playtest gets **its own deployment**. Live (`mochi-list`) and
staging (`mochi-staging`) keep their settings. Railway settings are the owner's call (CLAUDE.md).

### Settings

| Variable | Playtest value | What it does |
|---|---|---|
| `SEASON` | `pt1` (a new name per playtest) | A fresh season: new boards, new Tower floors, a new Bright serial count |
| `TEST_CLOCK_SCALE` | `2` | The account store's day and week run 2× fast: a "week" is 3.5 real days, so Seal claims, climbs and the weekly Moonstone reset twice a real week |
| `FARM_TIME_SCALE` | `2` | The town runs 2× fast, about 2 town days per real day (the design's "compressed town clock") |
| `MOON_MARKET` | `on` | Opens the fake Moon Market (play money, bot traders) and makes weekly Moonstone tradable |
| `ADMIN_TOKEN` | 32+ random characters | /admin (the v5.1 tab has the playtest numbers) and the admin grants below |
| `DATA_DIR` | the deployment's own volume | Never share a volume with live or staging |
| `EVENTS_KEEP_DAYS` | unset (owner's call; 90 suggested) | Unset or 0: no day of the event log is ever deleted (about 0.7 MB per 100 players per day). A number: day files older than that are deleted |

A 3-week season: start it with a new `SEASON` and end it by changing `SEASON` again after 3 real weeks. That is
6 compressed weeks at `TEST_CLOCK_SCALE=2`.

### Testers

- Everyone starts with **$10.00 of test money** (not real money).
- Whale-role testers (3-5) get **$150** by admin grant:
  `POST /api/admin/vault/grant {playerId, grants: [{kind: 'balance', cents: 14000}]}` with `Authorization: Bearer <ADMIN_TOKEN>`.
- Bots and internal testers can get Hero Book Saves without playing runs:
  `{kind: 'save', hero: 'witch', seed: 1}` (a hard bot build). Other grant kinds: `seal`, `kit`, `supply`, `moonstone`,
  `offer` (`src/server/routes/vault.ts`).

### What to watch (v5.1 numbers)

`/admin` → **v5.1** tab:
- Seal claims and equips; Saves kept and replaced.
- Tower climbs: median floor, F20 clears, share of Tower losses followed by an Arena fight within 15 min (target 25%+), share of climbs that changed the setup (target 30%+).
- Crafts by item; Crack steps, successes and Brights; market trades.
- Moonstone sold, Cracked and burned.
- Ranked and Casual pick share (no line under 5%).
- The stock of every currency per day (stardust under 3k, crystal under 150, unsold Moonstone under 2 per player).

`/admin` → **Economy**: mint and burn per resource, Moonstone included.

### Checks before inviting testers

```bash
npm run typecheck && npm run lint && npm test && npm run build
# against the playtest server (not live, not staging):
ADMIN_TOKEN=… BASE=https://<playtest host> npm run tower-api   # needs FARM_TIME_SCALE=3600 for its craft part: run it locally instead
ADMIN_TOKEN=… BASE=http://localhost:18xxx npm run market-api   # a local server with MOON_MARKET=on
```

The API checks create their own test players and write to the server they run against. Run them on a local server
or a fresh playtest deployment before testers join, never on live or staging.

## First public round

### Which deployment

- The round runs on **one deployment with its own volume**: the playtest deployment above (owner's rule: live and
  staging keep their settings), or live itself if the owner decides the public round is simply the live game. Never
  staging: it follows `main` and changes under the testers.
- Creating a deployment, setting its variables and pointing a domain at it are **Railway settings: the owner does
  them** (CLAUDE.md). An agent prepares the values and the checks, and stops there.
- Freeze the build for the round: ship a tagged release (`docs/ops/WORKFLOW.md`), note its version, and ship only
  fixes during the round. `GET /api/version` says what the testers run; every feedback row and error group carries
  that version too.
- `ADMIN_TOKEN` must be set (32+ random characters), or `/admin` and its numbers are off. `TEST_TOOLS` stays unset.

### Before the invites go out

1. `npm run typecheck && npm run lint && npm test && npm run build` on the commit to ship.
2. The browser checks on a fresh local server (`tests/e2e/README.md`): `e2e.mjs` (all sections, three viewports),
   `e2e-guide.mjs`, `e2e-run-end.mjs`, `e2e-site.mjs` (with `ADMIN_TOKEN`; it also throws a script error in the game
   and finds it in `/admin` → Errors).
3. `npm run security` and `npm run farm-api` on a local server (never on the playtest deployment once testers play).
4. On the deployment, by hand, on a real phone and a computer: a first visit (story → guide → first run → town),
   feedback from the settings panel (gear → 🎚 → Send feedback) shows up in `/admin` → Feedback with its screen, and
   `/admin` → Errors is empty or only shows what you expect.
5. `/playtest` reads right for this round: update **Known issues** in `src/web/playtest/playtest.ts` (add what the
   last round turned up, remove what is fixed).
6. `/admin` → Announce: a short banner for the round if there is something every tester must know.

### Invite flow

1. Who: the waitlist (`/admin` → Waitlist → Download CSV) and the people the owner picks. The owner decides how many
   per wave; a small first wave (the size is the owner's call) shows the blockers before most people arrive.
2. The invite message (the owner sends it; Thai and English): one line on what the game is, the link to `/play`, the
   link to `/playtest`, how long a first session takes (about 15 minutes), and "send feedback from inside the game:
   gear → Settings → Send feedback". No promise of rewards unless the owner has decided one.
3. Testers need nothing else: no login, no wallet, no install. Progress lives in their browser (say so: it is the
   first known issue on `/playtest`).
4. Note the date and size of every wave: the admin charts are per day, so a wave shows as a step.

### What to watch in /admin

| Tab | Look at | Act when |
|---|---|---|
| **Overview** | players per day, the funnel (landing → play click → game open → first fight → run end), day-1 retention, device and language split, the tile **Client errors today (groups)** | a funnel step loses far more people than the one before it (game open → first fight is the story and the guide; first fight → run end is the run itself) |
| **Retention** | cohorts by first game day (Bangkok) with D1 / D3 / D7 / D14, the First steps funnel of new players, where sessions end (screen and run day), runs per player per game day, what a returning player does first, and the size of the event log | a First steps step loses far more players than the one before it; one screen or run day collects most first-session quits; the event log line turns red (the folder passed 200 MB, or events were dropped: see `EVENTS_*` in `docs/API.md`) |
| **Errors** | groups by message: count, reports today, browsers, screens, devices, builds, the newest stack | a group with several browsers on one screen is a real bug: fix it first. One browser, many reports: likely one odd device or an extension. After a fix ships, Clear the group; it comes back if the error still happens |
| **Feedback** | the summary line (open, average rating, by screen) and every row with its screen, hero, run day, wins, language, device and build | read all of it daily; Mark done once it is in the triage list below |
| **Runs** | recent finished runs and fights (replay links) | a tester reports an unfair fight: open its replay |
| **Economy / V51** | mint and burn, the v5.1 numbers above | only on a deployment with those systems switched on |

What the Errors tab holds: script errors, unhandled promise rejections and game files that failed to load, sent by
the page itself (`src/web/app/errors.ts`; the game, the landing page, the wiki, the playtest guide and `/admin`):
message, top stack lines, page, screen, build version, device class. No
player id, no IP; what a player typed (the saved name, text fields, the input a JSON error quotes) is cut out of the
text before it is sent. A report is sent once per message per page load, at most 8 per page load;
the server allows 20 per IP per 10 minutes and keeps 300 groups.

A round in one room (a class, an office: one shared IP): the server allows 30 new players and 20 name changes per IP
per hour, so the 31st new player cannot start a run and the 21st cannot set a name until the hour passes. Try the
size of the round first on a local server: `npm run load` (`N=30`, one shared address by default).

### Collect and triage feedback

Daily during a round, one person:

1. Read `/admin` → Feedback and Errors, plus anything testers sent by chat.
2. Put each finding in one of four buckets (the `playtest-report` skill's routing):
   - **Bug**: plainly broken (a crash, a dead end, a wrong number). Has a screen and, if possible, an error group or a
     replay link. Goes to a `fix/` branch.
   - **Design change**: the player did not understand, or the game did not do what they expected. Needs the owner.
   - **Balance**: a number feels wrong (too hard, too slow, one hero always picked). Check with `npm run runs` /
     `npm run balance` before changing anything; a sim rule change bumps `SIM_VERSION`.
   - **Polish**: friction that does not stop anyone. Batch it for after the round.
3. Count how many testers said the same thing: three people stuck in one place beats one loud message.
4. Mark the rows done in `/admin`, and add what is still open to **Known issues** on `/playtest`.

At the end of a round, write one report per round from this template (from the `playtest-report` skill; sessions
watched live get one each). Label bot or AI playtests as such (FACTS rule 5): they are not testers.

```markdown
# Playtest report: <round name>

## Session info
- Dates: · Build (version / commit): · Deployment:
- Testers (invited / played / finished a run): · Devices (phone / tablet / computer): · Languages (TH / EN):

## Test focus
What this round was meant to find out.

## First impressions (first 5 minutes)
- Understood the goal? Understood the controls? (yes / partly / no, with the evidence)
- Where people stopped (the funnel steps with their numbers)

## Gameplay flow
### What worked well
### Pain points (severity: high / medium / low, and how many testers)
### Confusion points (where, and why)
### Moments of delight

## Bugs
| # | Description | Screen | Severity | Error group / replay | Reproducible |
|---|---|---|---|---|---|

## Numbers
- Funnel, day-1 retention, runs per player, hero pick share, average rating (how many rated)
- Client error groups: how many, how many browsers

## Overall
- Would play again? Difficulty (too easy / right / too hard)? Pacing? Session length?

## Top 3 priorities from this round
1.
2.
3.

## Routing
- Bugs → fix branches: · Design changes → owner: · Balance → sim checks first: · Polish → after the round:
```
