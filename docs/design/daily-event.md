# Daily Event: a micro season every day

Owner, 2026-12-09: "Daily Event = a micro season that changes every day (a hero of the day is stronger, shield day
buffs shields, banned lines)". Built 2026-12-10 on `feat/daily-event` (server game only; not on chain).

## What other games do

| Game | System | What we take | What we skip |
|---|---|---|---|
| Slay the Spire, Daily Climb | One seed + 3 modifiers for everyone each day, one daily leaderboard | Same rule for everybody, drawn from the date; the modifier is named and explained in one line | A separate daily mode and board (we put the rule on the normal Casual run instead) |
| Hearthstone, Tavern Brawl | One rule set a week, a card that says it in one sentence, a reward for the first win | One sentence per rule, shown before you start | The weekly cadence (the owner wants daily); a reward (left for the owner, see below) |
| Hades, Pact of Punishment | Each condition is one short line with an icon and a number | Icon + name + one effect line with the number | Player-chosen difficulty (our event is not a choice) |
| Super Auto Pets, weekly pack | The pool of units changes by the calendar | Closed Line: the shop pool changes for the day | Rotating whole packs (too big for a 10-line game) |
| Lantern Pass (competitor, memory note) | Appointment events at fixed hours (world boss, siege) | A visible clock ("time left") on the card | Fixed-hour appointments (players in other time zones miss them; our day rule lasts all day) |

Sources: the games' wikis (slay-the-spire.fandom.com/wiki/Daily_Climb, hearthstone.wiki.gg/wiki/Tavern_Brawl,
hades.fandom.com/wiki/Pact_of_Punishment, superautopets.wiki.gg) and `memory/competitor-lantern-pass.md`.

## The rules we built

One event per game day (the Tower's day: Bangkok midnight, `shared/vault.ts dayOf`). `src/sim/events.ts eventFor(day)`
draws it: each 7-day block is a shuffle of the 7 kinds, so every kind comes once a week and never two days in a row.

| Kind | Name (EN / TH) | Effect | Both sides? |
|---|---|---|---|
| star | Hero of the Day / ฮีโร่ประจำวัน | one hero (drawn): +10% max HP, +5% damage | the hero's side, yours or the opponent's |
| shield | Shield Day / วันโล่ | shields from skills and ultimates +30% | yes |
| ember | Ember Night / คืนถ่านแดง | burn and poison damage +35% | yes |
| bloom | Healing Moon / จันทร์ชุบชีวิต | every heal +40% | yes |
| giant | Giant Day / วันยักษ์ | max HP +35% (longer fights) | yes |
| fury | Sharp Moon / จันทร์คม | all damage +20% (shorter fights) | yes |
| closed | Closed Line / สายปิด | one line (drawn) is not sold in the shop | shop rule; never the hero's own line |

Numbers live in `EVENT_NUM` (one place to tune).

### Which modes

- **Casual Classic and Moon Sprint: yes.** The run takes the event of the day it starts and keeps it to its end (a run
  that crosses midnight never changes rules mid-run).
- **Ranked: no.** Arena equality: the Ranked fight stays the plain fight, the same as the on-chain engine. A daily rule
  in Ranked would also make a season's points depend on which days you played.
- **Tower: no (for now).** The Tower already has its own daily floor modifiers drawn from the day; a second daily rule
  on top would be two rules at once. Adding it later is small (the Tower fights also take start states).
- **Moon Duel, tutorial, chain mode: no.** The duel fights saved builds outside a run; the guided first run must stay
  the one the guide is written for; chain mode plays the Rust engine, which has no events.

### Why the event is fair

- It is a global rule: everybody's runs that day get the same one.
- In a fight it goes to **both** sides by the same rule: your opponent's saved build (made on another day) fights under
  today's rule too. Hero of the Day helps whoever plays that hero, on either side.
- Closed Line only removes options from your own shop. Your opponent may still have that line (a build from another day).

### How it is built

- `src/sim/events.ts`: the pool, `eventFor(day)`, `cleanEvent` (a stored or claimed event must be the real one of its
  day), `eventFightOpts(event, a, b)` (the simulate options), `closedLineFor` / `closedSkills`, the text in Thai and English.
- **Fights:** the event enters through `combat.ts SideStart`, the start state the Tower already uses (only `shieldP`
  is new, read only when set). A fight with no event, a shop-only event or a Hero of the Day nobody in the fight plays
  passes no start state, so it is the plain fight bit for bit: **`SIM_VERSION` stays 23, saved builds and replays
  keep working, and the Rust engine is unchanged** (`npm run ts-to-rust`: still bit-exact, 2000 fights + 2000 runs).
- **Run:** `RunState.event` (optional; `RUN_VERSION` stays 15: a run without it is the same run). The shop roll skips
  the closed line. `newRun` drops a forged event.
- **Server:** `GET /api/event` → `{ event, day, endsAt, now, next }`. The first fight of a Casual run names its event;
  `claimEvent` takes it only when it is today's or yesterday's real event (a run picked just before midnight), else the
  run has none. The run record keeps it (`RunTrack.event`), the fight record too (`FightRec.event`) so replays match.
  `validate.ts eventCheck` refuses a build with a skill of the closed line.
- **Client:** `features/event/dailyEvent.ts`: the card at the top of the town's Today card (icon, name, effect, time
  left), one line on the hero pick (Casual), a chip in the shop's HUD (tap: the effect; hidden on an upright phone,
  where the HUD row is full, so a toast says the event when the run starts), the same rule in local replays.

### Balance (bots, not players)

Bot builds (`aiBuild`, normal tier), each hero against the other nine, 24 builds each, 2026-12-10:

- Hero of the Day at +10% HP / +5% damage: the starred hero gains about 10–16 points (e.g. day 6 assassin 61 → 74,
  witch 38 → 54). A first try at +20% / +15% gave +20–30 points (assassin 85%), too much.
- Shield Day at +30%: knight 50 → 64 (day 6), 52 → 68 (day 10).
- Ember Night: pyro 58 → 66, thornguard 56 → 63 (day 6). Healing Moon: berserker 44 → 55. Sharp Moon: assassin 61 → 71.
  Giant Day mixed (pyro, thornguard, sage up; luckycat, chrono down).

Each event favours a different style, which is the point of a micro season; none pushes a hero above ~78%.

## Reward (owner 2026-12-12)

Player feedback (r/incremental_games): events with exclusive, miss-it-and-lose-it rewards feel like FOMO and a push to
pay. So the reward is nothing exclusive:

- **The day's first Casual or Moon Sprint run that ends with 3+ wins under the day's event pays +20 stardust**
  (`src/shared/eventReward.ts`). Stardust comes from every run; 20 is a Moon Gift day's worth (day 3 pays 20), about
  one Casual run of 3 wins. Every day at most +140 a week, under half of the first hero adoption (300).
- **The kind's badge:** the first time a player earns the reward on a kind's day they get its badge. Badges never
  reset (a missed day only waits, and every kind comes back each week). All 7 earn the title "Every Moon Weathered"
  (ผู้ผ่านทุกจันทร์); the name card can show the "n/7" badge (`shared/rank.ts`, cosmetic only).
- **Server:** `routes/meta.ts handleFinish` asks `routes/event.ts eventRunReward` after its own checks: Casual mode,
  not a run closed by an update, the run's event as the server recorded it on day 1 (`RunTrack.event`, so a client
  that sends no event gets none), wins without the tutorial's day-1 win. One reward per game day by the server's
  clock (`eventDay`, the Tower's day); a run of yesterday's event finished today counts for today. The record
  (`db.eventRewards`: last day, kinds, count) goes with its player. A retried `/finish` shows the same receipt.
- **Client:** the town card adds a green row (what pays today, or "Today's event reward is in") and the 7 badges
  (today's kind outlined, "n/7"); the run-end receipt says "+20 stardust · New badge: …". `GET /api/event?playerId=`
  adds `mine: { got, kinds }` (rate limited per address); without a player id the answer stays the same for everyone.
- Tests: `tests/event-reward-check.ts` (bots play whole runs through the real handlers), `tests/e2e/e2e-event-reward.mjs`.

![The reward row on a phone (Thai)](img/event-reward-phone.webp) ![Paid today, 3 badges (PC)](img/event-reward-pc-paid.webp)

## Left for the owner

1. ~~A reward?~~ Built (above), 2026-12-12.
2. **Ranked:** kept off. If wanted, the same "both sides" rule works there, but on chain it needs the Rust port.
3. **Tower:** kept off (it has its own daily modifiers).
4. **The pool:** 7 events now. Easy to add more (a new kind in `events.ts` + its text + a test).
5. **Chain port** (JJ): `SideStart` is not in the Rust engine's Arena path; the chain has no events until it is.
