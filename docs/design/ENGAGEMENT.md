# Proposal: a stronger reason to play one more run, and to come back tomorrow

**Status: proposal, nothing here is built** (owner, 2026-12-24: "propose new balance for making game more addicted").
The harder Tower (v3), the 15-minute egg and equipment on chain are separate changes and are taken as given.

Numbers for today come from the code. Paces come from `npx tsx tools/sim/loop-pace.ts`: arithmetic and dice on assumed
play habits, **not player data**. Every new number is a first guess to test.

## Where the loop is weak today

| # | Finding | Why it matters |
|---|---|---|
| 1 | The 15-minute egg (3 wins) comes from **Ranked runs only**, and there is one free Ranked run a day. A Casual run gives one egg a day, at 10 wins, and that one takes 24 h | Most runs end with nothing to open: the quick egg is rarely seen |
| 2 | Heroes get far apart. A regular player adopts at day 2, 7, 15, 29, 51 and 81; a light player's 4th takes until day 81 | A new hero is the biggest change to play, and the wait doubles just as the novelty fades |
| 3 | The v3 Tower has a wall at F10: bots with Kit stop at F9 (typical), and F9 without equipment (casual). Under the wall every day pays the same | "I lost at the same floor again" with nothing to show for it |
| 4 | Equipment is **not** slow at first: a player who clears F5 daily has a T3 weapon after about 11 climbs (slowest 10%: 26). Armour starts at F10 | Do not speed up weapons. The gap is for players stuck under F10 |
| 5 | Lv1 storage is full after 12 h | A player who comes once a day loses about half the town's work |

## The proposal, in order

### 1. An egg in the first good run of the day (do this first)

- The first Casual or Sprint run of a day with 3+ wins gives the 3-win egg. One a day; the 10-win egg and Ranked eggs stay.
- The run-end screen offers "Hatch now (15 min)" when a machine is free, and the town shows the timer.
- **Effect:** win → egg → one more run while it hatches → open it: a full loop in one sitting, every day.
- **Cost:** up to 7 more common-type eggs a week. Looks only, never power. A look already owned pays stardust, so watch income.

### 2. Smoother hero prices

| Hero | 1 | 2 | 3 | 4 | 5 | 6 | All |
|---|---|---|---|---|---|---|---|
| Today (stardust) | 300 | 700 | 1,400 | 2,400 | 3,600 | 5,000 | 13,400 |
| Proposed | 300 | 600 | 1,000 | 1,500 | 2,100 | 2,800 | 8,300 |

| Player (assumed) | Today: day of each hero | Proposed |
|---|---|---|
| light: 4 days a week, 4 wins, 1 Ranked + 1 Casual | 6 / 17 / 41 / 81 / 142 / 226 | 6 / 16 / 33 / 58 / 93 / 140 |
| regular: 6 days, 6 wins, 1 + 2 | 2 / 7 / 15 / 29 / 51 / 81 | 2 / 6 / 12 / 21 / 34 / 50 |
| active: 7 days, 8 wins, 1 + 3 | 1 / 4 / 8 / 15 / 26 / 41 | 1 / 3 / 6 / 11 / 17 / 26 |

A regular player then gets a new hero about every 1 to 2 weeks. Stardust also buys on the Market, so check prices there.

### 3. A loss in the Tower still moves something

- **Best-floor reward:** the first time each season a team passes its own best floor, 10 stardust a floor.
- **Boss progress:** a counted climb that stops at a boss shows how much of its HP was taken and today's best
  ("Golem: 82%, your best"). Display only.
- **The guiding lantern on chain:** it exists in the server game (a zone's monsters 6% weaker a step, 10 steps at most) and never
  counts on the boards. It is the answer to the F10 wall that keeps the Tower hard for everyone else.
- Not proposed: easier floors, or more weapon drops (finding 4).

### 4. Weekly goals the player picks

- Three goals a week from six (for example: clear F5 three times, win with 3 different heroes, hatch 4 eggs, 2 Daily Event badges,
  a 7-win run, repair or upgrade a landmark).
- Each pays 60 stardust; all three pay one Boss egg. Goals can be done in 2 or 3 days. An unfinished goal carries over; no streak.
- Daily rewards exist already (Moon Gift, Daily Event). A week needs a goal of its own, with room for days off.

### 5. A town that can wait a day

- Storage at Lv1 to Lv5: 12 / 14 / 16 / 20 / 24 h → 20 / 22 / 24 / 28 / 32 h.
- **Effect:** once a day is enough from the first level. The level still pays. This removes a chore, not a reason to come back.

## What we do not do

Players in school or university are testing this game, and some may be under 18. The aim is a game they are glad to come back to:

- no streak that resets, no reward that is gone for good after one missed day;
- no paid random items, no paid extra tries, no countdown sale;
- odds and guarantees stay visible (eggs, drops, upgrades);
- a natural end to the day: one counted climb and one free Ranked run, both banked up to 3 days. After the day's goals the town says
  "That's today's best rewards. See you tomorrow.";
- no push messages at night, and nothing outside a run enters a Ranked fight.

## How to know it worked

Ship 1 alone, then 2 and 3, then 4 and 5, about two weeks apart, so each effect can be seen.

| Measure | Want | Stop and rethink if |
|---|---|---|
| Players who start a 2nd run in the same session | up | – |
| Back the next day / after 7 days | up | flat after two changes |
| Counted climbs by players whose best floor has not moved in 5 climbs | up | they fall faster than before |
| Median session length | up a little | the top 10% of sessions pass 2 hours, or play after midnight grows |
| Survey: "I felt I had to play" (new question) | low | it rises while "I enjoyed it" does not |
| Stardust earned and spent a player a day | about equal | Market prices climb two weeks running |

With about 20 testers a small change cannot be told from luck: read the direction, ask the players, and do not quote percentages.

## Work and risk

| Step | Touches | Needs |
|---|---|---|
| 1 egg, 2 hero prices, 5 storage | `src/sim/farm.ts` and its Rust port | parity run, program upgrade |
| 3 best floor | server + `climb.rs` | program upgrade |
| 3 boss progress | client only | – |
| 3 lantern on chain | new account space, `climb.rs`, client | the largest piece; a new account or a grown `Gear` account before it ships |
| 4 weekly goals | server + a new on-chain counter | program upgrade |

If the lantern is wanted, decide **before** equipment goes to devnet: the `Gear` account's size cannot grow on the TEE later.

## Decisions for the owner

1. Is step 1 (the daily Casual egg) approved? Recommended: yes, and in the same program upgrade as equipment.
2. Hero prices: the proposed table, or a milder one?
3. The lantern: reserve room in the `Gear` account now? Recommended: yes.
