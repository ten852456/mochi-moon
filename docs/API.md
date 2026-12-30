# Mochi Moon server API

Node `http` server, JSON in and out, storage in `data/db.json` (`DATA_DIR` env overrides the folder).
Code: `src/server/` (`index.ts` routes · `fight.ts` fight + scout · `match.ts` matchmaking + AI tier ·
`meta.ts` run finish / profile / leaderboard · `store.ts` db + caps · `validate.ts` input checks).
Typed client: `src/web/app/api.ts` (`api.fight`, `api.replay`, `api.scout`, `api.finishRun`, `api.profile`, `api.leaderboard`).

Errors are `{"error": "..."}` with status 400 (bad input), 403 (run belongs to another player), 404, 409, 413 and 429.

A request body may be at most 64 KB (8 KB for `POST /api/errors`). A bigger one is answered `413 {"error": "too large"}`
and nothing of it is kept or parsed; the rest of it is read and thrown away for at most 2 seconds or 1 MB so the
sender can read the answer, then the connection is cut.

## Ids and names

- **runId**: the client's run id (UUID). 1–64 chars of `[A-Za-z0-9_-]`.
- **playerId**: a random id the client creates once and keeps in localStorage (same format). Untrusted, and it
  acts like a password: the server never returns another player's playerId.
- **Names**: an empty name or the old default `ผู้เล่น` becomes a stable unique name `Mochi-1234`, derived from the
  playerId (or the runId when no playerId is sent). The fight response returns it in `name`: store it as the
  player's name. Names are trimmed, max 24 chars, control / zero-width / bidi characters removed.

## POST /api/fight

Runs one fight of the day. Request:

```json
{ "runId": "3f2c…", "playerId": "p-8d1e…", "name": "", "day": 3, "rating": 1000,
  "build": { "hero": "knight", "skills": [{ "id": "shield", "v": "" }, { "id": "strike", "v": "" }], "look": 12345 } }
```

`playerId` is optional (but send it: it stops you meeting your own other runs). `rating` is clamped to 0–3000.

Run rules (sim v23, `src/sim/rules.ts`): day 1 of a new run may carry `"rules": "sprint"` to start a **Moon Sprint**
(5 wins, 8 HP; Casual only), and every build of that run then carries `"rules": "sprint"` too. No field (or
`"classic"`) is the 10-win Classic run, whose builds carry no mark. From day 2 on the server's own record of the run
decides; the field is ignored. The server validates a build with its run's rules, refuses a build whose mark does not
match the run (`400 build rules do not match this run`), refuses `rules: sprint` with `mode: ranked` or `tutorial`
(`400 {code: 'sprint_casual_only'}`), and matches a Sprint build only against Sprint builds (its own pool, its own AI).
The response says `"rules": "sprint"` for a Sprint fight. A Sprint run's day-1 relic must come from
`POST /api/sprint/start` (below); days 3 and 5 are offered in the fight responses like any relic day.

Matchmaking:

1. Candidates: saved builds of the same day, not this run, not this player, and **not a snapshot or opponent run
   already met in this run** (the server tracks each run's opponents).
2. Rating window ±200, then ±350, then ±500; the first window with candidates wins; random pick among the 5 closest.
3. No candidates → AI opponent with a tier: days 1–2 `easy`; then `hard` on a 3+ win streak or rating ≥ 1120;
   `easy` on a 2+ loss streak or rating < 940; else `normal`.
4. Guided tutorial: `"tutorial": true` on **day 1 of a run the server has never seen**, once per `playerId`, skips
   matchmaking and fights a training AI (an `easy` bot cut to one skill; the server tries a few bots/seeds and keeps
   the first fight the player wins). The response then has `"tutorial": true`. Any other case ignores the flag.

Response:

```json
{
  "fightId": "6457c3cd", "seed": 912873, "day": 3,
  "name": "Mochi-4401",
  "opponent": { "name": "Far", "ai": false, "arch": "control", "build": { "hero": "witch", "skills": [] }, "rating": 1290 },
  "match": { "window": 350, "pool": 1 },
  "result": { "winner": 0, "events": [] },
  "won": true, "rating": 1016
}
```

AI opponent: `"opponent": { "name": "AI · นักรบหนาม", "ai": true, "tier": "easy", "arch": "tank", … }`, `"match": { "window": null, "pool": 0 }`.

## POST /api/sprint/start

`{ "playerId": "p-8d1e…", "hero": "knight" }` → `{ "relics": ["ironhide", "sigil", "sundial"], "re": [["…", "…", "…"]] }`

The day-1 relic offer of this player's next Moon Sprint (`re` = its rerolls, in order). The offer comes from a seed
only the server knows; the same seed is kept until a Sprint's first fight uses it, so asking again returns the same
offer (for another hero: that hero's offer of the same seed). The run's first fight is checked against it: a day-1
relic that is not in this offer (or its rerolls) is refused, and a Sprint that never asked has no day-1 relic.
429 over 60 calls a minute per IP; players with no town yet share the Ranked offer's budget of new players per IP.

## The Guild's town (test only: `TOWN_LOOP=on` together with `PICK_MODE=on`)

Single heroes ("knight#12") instead of hero types. Rules: `src/shared/roster.ts`; records: `db.rosters`.

- `GET /api/roster?playerId=`: the heroes, the Hero Hall size, the Guild's offer of 3 and picks left, the open Arena run, the odds of a new hero type. Stores nothing.
- `POST /api/roster` `{ playerId, op }`: `{ op: 'pick', i }`, `{ op: 'hall' }` (bigger Hero Hall), `{ op: 'call' }` (a new hero type), `{ op: 'train', hero }` / `{ op: 'rest', hero }` (to and from the Training Ground, 3 places) or `{ op: 'star', hero }` (level 10 and its price in wood, ore and crystal give the next star, up to 5; stars 1, 3 and 5 roll a trait), `{ op: 'name', hero, name }` (a name tag, from the first star on; up to 14 characters, empty takes it off) or `{ op: 'wear', hero, look }` (the Dressing Room for one hero: pieces the player owns or the hero came in, paid in stardust). Every hero comes in a random first costume (`w0`, seen on the offer; looks only) and with their own stat roll (`iv`: HP, Attack, Defense, -20 to +20 percent of the type's; never used in the Arena). Answers `{ roster, farm, got?, call? }`.
- `tower.climb` in that answer: `team`, `floors` (only those whose fight is over), `loot`, `over`, `rest` (they rest before the next floor), `left` (ms until this fight or rest ends) and `now` (the fight that is on: floor `n`, its seed `s`, `gone` ms, `speed`; the browser runs the same fight and shows it live). A floor takes 12 times its fight's length: the fight, then the rest.
- `GET /api/roster/market?playerId=`: the Market (`src/shared/heroMarket.ts`): the trader's heroes of today and those other players sell, named by a random offer id. 409 until Tower floor 5 is beaten.
- `POST /api/roster` also takes `{ op: 'sell', hero, price }`, `{ op: 'unsell', hero }`, `{ op: 'buy', id, price }` (the price the buyer saw; 409 when it changed or the hero is sold) and `{ op: 'ritual', hero, from, trait }` (`src/shared/heroRitual.ts`: `from` is gone, `hero` gets their trait of the same star, 300 stardust; opens with the first 5-star hero).
| `GET /api/roster/board?playerId` | The Tower's Leaderboard of the new town: the best climb of every player (highest floor, then the shortest time, then most heroes standing). At most 50 rows, and the player's own. 404 when `TOWN_LOOP` is off |
- `POST /api/farm`: `send` and `recall` take a hero's own name; the answer has `crew`, the heroes who can work.
- One job at a time: a hero in a yard, in training, in the Tower, for sale or in the Arena is refused (409, `hero is at work`, `hero already in training`, …) by `train`, `climb`, `sell`, `ritual`, `send` and `pick/start` until the player calls them back (`recall`, `rest`, `unsell`, `home`).
- `POST /api/pick/start`: `hero` is one of the player's own untrained heroes. 409 with the open run while another hero is in the Arena.
- `POST /api/pick/act`: also `{ op: 'giveUp' }`. A won run gives the hero 1 star, a first trait and its build; a lost or given up one removes the hero. The last fight's answer has `fight.paid`.

## Hex mode, "pick mode" in the code (test only: `PICK_MODE=on`)

The "pick, place, market" run (`src/sim/pick/`, `src/server/routes/pick.ts`). Off by default: every route then answers
404, and `GET /api/vault` has no `pickOpen: true`, so the Arena does not show the mode. Casual only, off chain, and it pays nothing yet. The server holds the whole run; the client sends what the player
did and gets the run back (without its seed, and without skills still face down).

- `GET /api/pick?playerId=` → `{ run }`: the player's last run (`{ id, n, run }`), or `null`.
- `POST /api/pick/start {playerId, hero, look?}` → `{ run }`: a new run; an open one is given up. `look` is the costume's
  number (a picture only), kept for the whole run and shown to the players who meet this board.
- `POST /api/pick/act {playerId, id, n, op, name?}` → `{ run, gone?, fight? }`: one action. `op` is an `Op` of
  `src/sim/pick/run.ts` or `{ "op": "fight" }`. `n` is the run's action count: a repeated or late request changes
  nothing and gets `409` (`code: "step"`) with the run as it is. An action that is not allowed gets `400` with the
  reason in `code`. Every action is rolled with a fresh secret seed. A fight's answer has `fight.replay`
  (`{ a, b, seed, round }`, both sides as fought): the page plays the same fight in the arena from it.

Opponents are boards other players fought the same round with (closest in wins, never the same twice), else a bot.
Kept: 1 run per player (2,000 in all), 60 boards per round. A new `PICK_VERSION` drops both.

## GET /api/replay/:fightId

```json
{ "id": "6457c3cd", "day": 3, "seed": 912873, "a": { "name": "Mochi-4401", "build": {} },
  "b": { "name": "AI · นักรบหนาม", "build": {}, "ai": true, "tier": "easy" }, "winner": 0, "v": 9, "createdAt": 1795082693307 }
```

## GET /api/scout?day=&rating=&runId=&playerId=

Today's arena before a fight: the archetype mix of the builds the next fight could meet (same rules as matchmaking,
including the no-repeat filter when `runId` is given). No builds and no names are returned. A run on record is
scouted by its own rules; before a run's first fight `&rules=sprint` scouts the Moon Sprint pool.

```json
{ "day": 2, "total": 3, "window": 200,
  "counts": { "tank": 0, "burst": 1, "scaling": 0, "control": 2 },
  "pct": { "tank": 0, "burst": 33, "scaling": 0, "control": 67 },
  "top": "control", "ai": null }
```

Nobody to meet: `{ "total": 0, "window": null, …, "top": null, "ai": { "tier": "hard" } }`.

A build's archetype = its skills' archetypes, with the hero's archetype counted 1.5×.

## POST /api/run/finish

Call once when a run ends (10 wins, dead, or conceded). Request:

```json
{ "playerId": "p-8d1e…", "runId": "3f2c…", "name": "Mochi-4401", "hero": "knight",
  "wins": 8, "losses": 2, "day": 10, "build": { "hero": "knight", "skills": [] } }
```

Checks: ids valid, hero exists, `0 ≤ wins ≤ 8`, `wins + losses` is `day` or `day − 1` (conceded before fighting),
build valid for that day and of that hero. If the server already saw this run with another playerId → 403.

**Only fights the server ran count**: counted wins = min(claimed, wins the server recorded for this runId);
counted losses = max(claimed, losses recorded). `capped: true` when the claim was higher.

Reward (ผงดาว / `stardust`) by counted wins: `0:5 1:10 2:15 3:25 4:35 5:50 6:65 7:80 8:100 9:120 10:160`, +70 for a flawless 10–0.
A Moon Sprint pays half of that at the same progress (w wins = half of 2w wins, rounded up): `0:3 1:8 2:18 3:33 4:50 5:80`,
with no flawless bonus. The mode's multiplier (Casual: half) comes after.

```json
{ "already": false,
  "reward": { "base": 130, "flawless": 0, "stardust": 130, "wins": 8, "capped": false },
  "run": { "runId": "3f2c…", "name": "Mochi-4401", "hero": "knight", "arch": "tank", "wins": 8, "losses": 2,
           "day": 10, "stardust": 130, "season": "s1", "finishedAt": 1795082693307 },
  "player": { "name": "Mochi-4401", "stardust": 145, "runs": 2, "wins": 10, "losses": 6,
              "best": { "runId": "3f2c…", "hero": "knight", "wins": 8, "losses": 2, "day": 10, "finishedAt": 1795082693307 } } }
```

Idempotent: calling again for the same runId returns the stored reward with `"already": true` and adds nothing.

## GET /api/profile?playerId=

```json
{ "known": true,
  "player": { "name": "Mochi-4401", "stardust": 145, "runs": 2, "wins": 10, "losses": 6, "best": { } },
  "recent": [ { "runId": "3f2c…", "name": "Mochi-4401", "hero": "knight", "arch": "tank", "wins": 8, "losses": 2,
                "day": 10, "stardust": 130, "season": "s1", "finishedAt": 1795082693307 } ] }
```

`recent` = last 20 finished runs, newest first. Unknown player: `"known": false`, zero totals, `best: null`,
and the default `Mochi-…` name for that id.

## GET /api/leaderboard?period=moon|day|tower|season[&playerId=]

One row per player: each player's best run in the period (most wins, then fewer losses, then earlier day, then
earlier finish), top 50. `season` = the current season (env `SEASON`, default `s1`); `day` = runs finished today
(Thailand date, UTC+7). `players` = how many players are ranked. With `playerId`, your row gets `"you": true`, and if
you rank below 50 your row comes back as `me`.

```json
{ "period": "day", "season": "s1", "date": "2026-11-19", "players": 37,
  "rows": [ { "rank": 1, "runId": "3f2c…", "name": "Mochi-4401", "hero": "knight", "line": "shield", "wins": 8,
              "losses": 2, "day": 10, "stardust": 130, "season": "s1", "finishedAt": 1795082693307, "runs": 4, "you": true } ],
  "me": { "rank": 61, "…": "…" } }
```

Moon Points (`docs/design/RANK.md`): the profile answer also has `rank` (points, tier, step, checkpoint, next step,
place, earned titles and badges, the picked ones, stats and the name `card`); every leaderboard row has a `card`
(title, tier, step, frame); a Ranked `/api/run/finish` answer has `moon` (before, after, delta, base, mult,
checkpoint, `up` on a new step or tier, `frame` on a tier's first time); a fight answer has `cards: { me, opp }`
(opp null for an AI).

`period=moon`: the season's Moon Points board (`rows[].pts`, `mult`, `table`; your own row as `me` with `goal`:
the points to the next title place). `period=tower`: the Tower's Fair column top 20 (`rows[].floor`).

## GET /api/rank?playerId=

`{ season, mult, table, pts, tier, step, checkpoint, next, place }`: the Ranked button's table and today's boost.
Without a player only `season`, `mult` and `table`.

## POST /api/profile/look

`{ playerId, title?, badges? }` → `{ rank }`. `title`: a title id the player has earned, or `''` for none;
`badges`: up to 3 badge ids the player has earned. Anything not earned → 400; an unknown player → 404 (random ids
make no records). 100 per IP and 30 per player an hour.

## POST /api/profile/name

`{ playerId, name }` → `{ name, player }`. The profile page's rename: the name is cleaned like every name (no markup,
24 characters at most, empty = the default `Mochi-1234`) and is written to the player, their finished runs and their
saved builds, so the leaderboard and rivals see it at once (`stored: true`). A player id the server has never seen
(no profile, run or saved build) only gets the cleaned name back (`stored: false`) and nothing is written; the browser
keeps the name and sends it with its next fight. 100 renames per IP per hour, checked first, and 5 per known player per hour (429 after).

## GET /api/stats

`{ "snapshots": 17, "fights": 17, "runs": 2, "players": 3 }`

## Storage and caps

`data/db.json`, written 300 ms after a change, via a temp file + rename. A failed write is logged
(`could not save …`) and the server keeps running. Snapshots/fights from another `SIM_VERSION` are dropped on load.

| Collection | Cap (oldest dropped first) |
|---|---|
| `snapshots` | 300 per day |
| `fights` (replays) | 2000 |
| `tracks` (per-run opponents met + daily results) | 5000 runs |
| `runs` (finished runs) | 5000 |
| `players` | 20000 (least recently updated dropped) |
| `defense` (what saved builds did, per owner) | 20000 owners (longest untouched dropped), the latest 20 results each |
| `duels` (Moon Duel: the day's duel and the streak, per player) | 20000 players (longest untouched dropped, never a record of today or yesterday) |
| `daily` (Moon Gift: the day of the last daily claim and the claim count, per player) | goes only when both the player's town and player record are gone |

## Pages

The server serves these pages from `dist/`: the landing page `/` (`src/web/index.html`, `landing.ts`), the game
`/play` (`src/web/play/index.html`), the back office `/admin` (`src/web/admin/`), the wiki `/wiki` and the playtest
guide `/playtest` (`src/web/playtest/`). An old share link
`/?replay=…` (any `/` with a query) is forwarded to `/play` with the same query.

## Public site (src/server/routes/site.ts)

Stored apart from the game: `data/site.json` (waitlist, feedback, banner) and `data/events/YYYY-MM-DD.ndjson`
(one usage event per line). No raw IPs are written; IPs are kept in memory for rate limits only.

| Route | Body / answer | Rules |
|---|---|---|
| `POST /api/waitlist` | `{ telegram?, x?, email?, wallet?, consent: true, lang, src, hp }` → `{ ok }` (the same answer for a new and a repeat sign-up, so the form never tells who is on the list) | at least one of Telegram, X, email; each must match its format (Solana address is base58); one entry per handle or email (case-insensitive); 40 well-formed sign-ups per IP per hour; `hp` is a honeypot |
| `POST /api/feedback` | `{ rating?: 1–5, text?, screen, runId?, hero?, wins?, day?, lang, device, ver }` → `{ ok }` | rating or text required; text cut at 1000 characters; 60 per IP per hour. `screen` is the screen the player was on; `day`, `hero`, `wins` and `runId` come with an open run |
| `POST /api/errors` | `{ kind: 'error' \| 'promise' \| 'load', msg, stack?, src?, page?, screen, device, ver, v? }` → `{ ok }` | a client error report from one of our pages (`src/web/app/errors.ts`): `page` is `play`, `landing`, `wiki`, `playtest` or `admin` (a report without it counts as `play`); the landing page fetches the reporter only when it has an error to report. Body at most 8 KB; message cut at 300 characters, stack at 8 lines; origins, query strings, e-mail addresses and long ids are removed; 100 per IP per 10 minutes and 1,500 per hour from everyone. Kept in `data/client-errors.json`, one group per message (numbers and build hashes do not split a group), at most 300 groups; no IP, no player id; the visitor id only as a short hash, to count browsers. The page cuts what the player typed (saved name, text fields, the input a JSON error quotes) out of the text before sending |
| `POST /api/events` | `{ v: visitorId, p?: playerId, events: [{ e, screen?, hero?, src?, lang?, device?, day?, wins?, tier?, p50?, p95?, longtasks?, secs?, mem?, mode?, days_since_last?, session_n?, step?, action?, panel?, row?, run_day?, same?, kind?, act?, losses?, n? }] }` → `{ ok: counted }` | browser events allowed (the one list for the client and the server is `src/shared/events.ts`): `landing_view`, `play_click`, `docs_view`, `game_open`, `session_start` (`session_n`: this browser's session count; `days_since_last`: whole game days since the session before, none on the first; a session ends after 30 minutes away), `quit` (`screen`, `run_day` (0 = no run open) and `session_n` when the tab is hidden; sent again in a session only when the place changed, the admin page keeps the last of each browser session), `story` (`action` watched / skipped, `panel` it ended on, `src` prologue or the zone), `tutorial_start`, `tutorial_done` (`action` done / skipped, `step`), `first_step` (`step`: repair, work, run1, taster, lv2, run2, seal; once per step), `run_start` (`hero`, `mode` ranked / casual), `shop_undo`, `today_tap` (`row` of the town's Today card), `share_card` (`action` shared / saved / failed, `src` share / save), `replay_tap` (`src` end / town, `same` 1 / 0, `mode`), `next_goal_shown` (`kind`), `run_leave` ("Leave for now" on a fight's result; `day` = the run day that waits), `pick_for_me` (the Casual shop's "Pick for me"; `day`, `n` cards bought), `day_card_tap` (a tap on the open run's day in the town; `day`, `src` today / play / arena), `defense_card` (`act` show / close of the town's "While you were away" card, with `wins` and `losses`), `duel_card` (`act` show / open / go / practice / rematch / play: the town's Moon Duel row and the rematch button), `feedback_open`, `perf_summary` (frame times of one scene: `screen` town / combat / tower, `tier`, `device`, `p50` / `p95` ms between frames, `secs` measured, `longtasks`, `mem` JS heap MB; sent when the tab is hidden or closed); numbers are rounded and kept within 0–999 (`secs` up to 86,400, `longtasks` and `session_n` up to 99,999, `mem` up to 9,999), text is cut to 24 safe characters; at most 30 per batch, 240 per IP per minute. No personal data: a name, the two random ids and these fields |
| `GET /api/announce` | `{ on, th, en, at }` | the banner set in /admin |

The server adds its own events: `fight` (after every fight it ran: player, day, won, AI, tutorial), `run_end` (a
newly finished run: hero, counted wins, cleared, mode), `waitlist`, `feedback` and `client_error` (group key, screen,
device); from the town and the meta game: `town_collect` (wood, ore, crystal a collect brought in; an empty collect is
not logged), `town_upgrade` (building, level), `hero_adopt` (n: heroes owned after it, hero), `egg_hatch` (kind,
rarity, dupe), `dress_save` (hero, stardust), `ticket_craft` (n), `ticket_spend` (mode ranked, free: the day's free
ticket or a crafted one), `rank_up` (tier, step, frame), `title_earned` (title, from ranked / tower), `defense_seen`
(wins, losses: saved-build results a player was shown and closed), `duel_done` (won, counted, rematch: one Moon
Duel or rematch the server ran) and `daily_claim` (n: claims in all, step 1-7 paid, gap: whole days since the claim
before, 0 on the first; swapped: a full ticket bag got the ticket's craft materials), next to the
v5.1 ones (`seal_*`, `save_keep`, `tower_climb`, `craft`, `crack`, `glow`, `market`, `overtime`, `gear_*`). The browser
cannot send these names.

Limits of the event log (`src/server/game/eventLog.ts`): per UTC day the browser's events may take 8 MB and the
server's own 24 MB (`EVENTS_CLIENT_DAY_MB`, `EVENTS_SERVER_DAY_MB`); events past a budget are dropped until the next
UTC day and counted on the admin Retention tab, and a flood of browser events never crowds out the server's.
`EVENTS_KEEP_DAYS` deletes day files older than that many days; it is 0 (never delete) unless the owner sets it.
Past `EVENTS_WARN_MB` (200) in the folder, the server log and the Retention tab say so.

## Admin API

Every `/api/admin/*` call needs `Authorization: Bearer <ADMIN_TOKEN>` (a server env var, 32+ random characters; without it
admin answers 503). Ten wrong tokens from one IP, or 50 in total, within 10 minutes get every further wrong token a 429 for the rest of the window; the right token always gets in. These counters are kept apart from the public rate limits, which only ever drop expired entries.

| Route | Answer |
|---|---|
| `GET /api/admin/overview?days=14` | totals, per-day players / visitors / fights / runs / waitlist / feedback (UTC days), funnel (landing → play click → game open → first fight → run end → waitlist), day-1 retention by game day (Bangkok), heroes from real finished runs, language and device split |
| `GET /api/admin/retention?days=30` | by game day (the calendar day in Bangkok, UTC+7; 2 to 60 days): `cohorts` (first-seen day, new players, and for D1 / D3 / D7 / D14 `{ back, of }` or null while that day is not over), `total`, `perDay` (players, new, returning, sessions, runs started and finished, finished runs per player), `steps` (the First steps funnel of new players), `returnFirst` (on a day back: town collect first, a fight first, neither), `quits` (where sessions ended), `story` (prologue watched / skipped) and `log` (the event folder: files, bytes, oldest day, today's use of each budget, events dropped) |
| `GET /api/admin/feedback` · `POST /api/admin/feedback/done {id, done}` | newest 500 feedback rows, each with where it was sent from (screen, hero, run day, wins, language, device, build); mark done / reopen |
| `GET /api/admin/errors` · `POST /api/admin/errors/clear {id}` or `{all: true}` | client error groups, newest first: message, kind, count, reports today, browsers, pages, screens, devices, builds, the newest stack; clear one group or all (a cleared error comes back if it happens again) |
| `GET /api/admin/waitlist` · `GET /api/admin/waitlist.csv` | the list, newest first; CSV with formula-safe cells |
| `GET /api/admin/runs` | newest 100 finished runs and 50 fights (with replay ids) |
| `POST /api/admin/announce {on, th, en}` | set or clear the banner |

## Defense log ("While you were away")

Code: `src/server/routes/defense.ts`. Every fight the server runs saves that day's build as an opponent for other
players. When another player's run fights it, the build's **owner** gets one result (a draw is not a result). The
record is kept per owner (`db.defense`), not on the saved build, which can be replaced or evicted at any time. Display
only: nothing here enters a fight, pays anything or moves a rating. Identity is the playerId, as for the town and the
store.

- `GET /api/defense?playerId=…` → `{ wins, losses, total: { wins, losses }, latest: [...] }`. `wins` / `losses` are
  the results not shown to the owner yet, `total` every result so far, `latest` the newest 20 (newest first):
  `{ n, t, won, day, hero, opp, oppHero, fresh, rematch }` = the entry's number (the owner's own count of results),
  when, the owner's build won, the run day, the owner's hero, the other side's display name and hero (what a
  leaderboard row shows; never its player id, run id or build), whether it is not shown yet, and whether the build
  that won can be fought again (`POST /api/duel { rematch: n }`, below). An unknown player gets zeros; a look never creates a record. 120 per IP per minute.
- `POST /api/defense/seen { playerId, wins, losses }` → the same view plus `ok: true`. Send back the `total` that was
  read: results up to those totals are no longer new, so a result that arrived after the read stays new. The seen
  totals only move forward and never past what exists; the same call again changes nothing. 60 per IP per minute and
  120 per player per hour (429 after).

Limits: the latest 20 results per owner, 20,000 owners (the longest-untouched records go first). The server logs
`defense_seen` (wins, losses newly marked); the browser sends `defense_card` (`act` show / close, `wins`, `losses`).

## Moon Gift (the daily reward)

Code: `src/server/routes/daily.ts`, table `src/shared/daily.ts`, design `docs/design/daily-reward.md`. One claim per
Bangkok game day on a 7-step track that loops. The step is the count of claims, not the calendar: a missed day pauses
the track, it never resets it. The server's clock is the only clock.

- `GET /api/daily?playerId=…` → `{ day, claimed, n, step, week, steps: 7, gifts: [{ wood?, ore?, crystal?, stardust?, ticket? } × 7], turnIn }`.
  `claimed`: today's gift is taken; `n`: claims in all; `step` (0-based) and `week`: what the NEXT claim pays
  (today's when not claimed, else tomorrow's); `turnIn`: ms until the next gift opens (Bangkok midnight). A look
  creates nothing. 120 per IP per minute.
- `POST /api/daily { playerId }` → claims today's gift: the view above plus `{ got, paidStep, swapped? }` (`got`: what
  was added). Wood, ore, crystal and a ticket go into the town (made if the player has none yet, under the per-IP new
  town limit), stardust onto the player; a reward may go past the warehouse cap. With the ticket bag full (8) the
  ticket comes as its craft materials (30 wood + 20 ore, `swapped: true`). A second claim the same day is
  `409 claimed` (with the view). 30 per IP per minute. Nothing here enters a fight (arena equality).

## Moon Duel and the defense rematch

Code: `src/server/routes/duel.ts`. A two-minute daily fight outside the Arena. A **saved build** is the snapshot the
fight route keeps of every run day it ran (validated then); a duel never takes a build from the client. Identity is
the playerId, as for the town and the store.

- `GET /api/duel?playerId=…` → `{ day, done, won?, streak, streakDays: 7, reward: { win: { wood: 12 }, loss: { wood: 5 } }, practiceLeft, builds: [{ id, day, hero, line, skills, shiny? }] }`.
  `day` is the game day (Bangkok); `done` says the day's counted duel was fought (`won`: how it went); `streak` is
  counted duels on days in a row (it stands until a day is missed); `builds` are this player's own saved builds to
  pick from: the last saved day of each of their 6 newest runs. A look creates nothing. 120 per IP per minute.
- `POST /api/duel { playerId, build }` → one duel with that saved build (`build`: an `id` from the GET; a build that
  is not this player's, or is gone, is `404 no_build`). The opponent is another player's saved build of the same run
  day, closest in rating (the Arena's matchmaking, never the player's own builds), else an AI of that day. The fight
  is the Arena's own `simulate`. Answer: the view above plus
  `{ counted, rematch, won, draw, paid: { wood }, fight: { id, day, seed, a, b, winner, v }, opponent: { name, ai, tier?, line, shiny? } }`;
  `fight` has the shape of `GET /api/replay/:id` (the browser replays it from the seed).
  - The first duel of a Bangkok day is **counted**: it pays wood into the town (**12** for a win, **5** for a loss or
    a draw; a player with no town gets none), moves the streak, and keeps one replay (`fight.id`).
  - Every later duel that day is **practice**: it pays nothing, moves nothing and keeps no replay (`fight.id` is `''`).
    At most 30 practice duels and rematches per player per day (`429 practice_limit`).
- `POST /api/duel { playerId, rematch: n }` → the **rematch** of a lost defense entry (`n` from `GET /api/defense`,
  an entry with `rematch: true`): it fights the attacker's saved build of that day if it still exists, on that run
  day, against this player's saved build of that day (the hero that lost first, else the build of the nearest day).
  Once per entry; pays nothing; never uses the day's counted duel. `409 no_rematch` when the entry is not there, was
  won, was already used, or the build is gone; `404 no_build` when the player has no saved build left. Sending
  `build` with `rematch` is `400`. The attacker's build id is kept on the server (in the defense entry) and never sent.
- 30 `POST`s per IP per minute.

Outside the Arena: a duel writes only the duel record (`db.duels`), the town's wood, the counted duel's replay and the
used-rematch mark. It moves no rating, no defense counter, no run, no ticket, no stardust and no Moon Points, and the
other player is not told (`tests/duel-check.ts`). The server logs `duel_done` (won, counted, rematch); the browser
sends `duel_card` (`act`).

## Farm (idle town)

Rules and numbers: `src/sim/farm.ts`; design: `docs/design/FARM.md`. The server's clock is the only clock.

- `GET /api/farm?playerId=…` → the farm as of now: `res`, `caps`, `lv`, `slots`, `jobs` (per landmark: `hero`,
  `ready`, `fill`, `fullIn` ms), `free` (banked free runs), `tickets`, `runsLeft`, `owned`, `rotation`, `usable`,
  `inRun`, `eggs`, `odds`, `cosmetics`, `stamps`, `headStart`, `newbie`, `monument`, `runLimit`, `scale`. An unknown
  player gets the farm they would start with (`stored: false`); a look never creates a record.
- `POST /api/farm {playerId, ops}` → one visit, ops applied in order, **all-or-nothing** (409 `{error, at}` names the
  op that failed). Ops: `send {b, hero}`, `recall {hero}`, `collect {b?}`, `craft {n}`, `upgrade {b}`,
  `unlock {hero}`, `pour {res, n}`, `repair`. At most 32 ops. Limits: 120 calls per player per hour; a new town
  needs the per-IP allowance (100 new towns per IP per hour).
- `POST /api/farm/hatch {playerId}` → hatches the first egg if it has its work-hours: `{got, farm}`.
- `POST /api/fight`, day 1 of a new run: 409 `{code: 'hero_locked'}` when the hero is not owned or in the free
  rotation, 409 `{code: 'no_runs'}` when there is no free run or ticket left (the tutorial run is free).
- `POST /api/run/finish`: `reward.eggs` = work eggs laid by this run (3 and 10 win marks).
- Env: `FARM_TIME_SCALE` (playtests: 60 = one game hour per real minute), `FARM_GATE=off` (no hero lock, no run
  limit), `FARM_LAUNCH` (players known before this time own every hero).
