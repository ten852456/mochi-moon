# Moon Gift: the daily reward

Owner task of 2026-12-09 ("Daily Reward"). Built 2026-12-10 in the server game (`/play?chain=0`); chain mode keeps
the old Day card until it is ported. Code: `src/shared/daily.ts` (the table), `src/server/routes/daily.ts` (the
route), `src/web/features/town/dailyGift.ts` (the row and the window). Tests: `tests/daily-check.ts` (in `npm test`),
four checks in `tests/security-check.ts`, browser check `tests/e2e/e2e-daily.mjs`.

## What already existed

- **Day card** (`src/sim/farm.ts` `stamp`, shown as a Today row): any collect or run stamps the day once; 7 stamps
  (total days, never in a row, a new card starts with 2) pay 2 crystal + 24 egg hours. It is passive (no claim, no
  moment) and it lives in the sim, which is ported to Rust (`onchain/engine/.../farm.rs`), so changing it means a
  re-port and JJ's review.
- **Moon Duel** (`routes/duel.ts`): one counted fight a Bangkok day for 12 / 5 wood and a streak of days in a row.
- The Bangkok game day (`bkDay`, UTC+7) is already the day for free tickets, craft caps, duels and find rolls.

So the Daily Reward is new server code next to the duel, not a change to the sim.

## Other games

| Game | How it works | Missed day |
|---|---|---|
| Genshin Impact (HoYoLAB check-in) | a monthly calendar; the reward is by the **number of check-ins**, not the date; resets on the 1st | the next reward simply waits; "make-up cards" fill a few gaps a month ([Game8](https://game8.co/games/Genshin-Impact/archives/321404), [Pocket Tactics](https://www.pockettactics.com/genshin-impact/daily-check-in)) |
| Cookie Run: Kingdom | Gift Month: 7 steps, the 7th is the month's Epic Cookie; "Daily Gifts" events: a streak with up to 3 saves | Gift Month never resets (steps are taken in order); streak events reset after the saves run out ([Gift Month](https://cookierunkingdom.fandom.com/wiki/Gift_Month), [White Lily's Daily Gifts](https://cookierunkingdom.fandom.com/wiki/White_Lily_Cookie's_Daily_Gifts)) |
| Clash of Clans | no login calendar; the **Star Bonus** pays loot once a day for 5 stars of play; up to 2 chances bank | a missed day is not lost while a chance is banked ([GottaBeMobile](https://www.gottabemobile.com/clash-of-clans-star-bonus-how-it-works/), [Trophy Coach, 2026-11 rework](https://trophycoach.com/clash-of-clans/guides/clash-of-clans-star-bonus-magic-snacks-emotes-update-november-2026)) |
| AFK Arena | 7-day sign-in **events** (diamonds, scrolls, chests on day 7) and daily quests; no lasting calendar | an event's days must fall inside its window ([AFK Arena wiki: Events](https://afk-arena.fandom.com/wiki/Events)) |
| Lantern Pass (Thai competitor, memory note 2026-12-07) | appointment events (world boss, siege, guild war) rather than a login gift; a center "Collect" button on the phone nav | n/a |

**What we take:** a short 7-step track with a bigger last step (Cookie Run, AFK Arena); the step counts claims, not
dates (Genshin, Cookie Run Gift Month), so a missed day only pauses the track; one tap to claim with a clear moment
(every game above); the reward goes into the town like the Star Bonus loot goes to the treasury.

**What we skip:** streak resets and make-up items (they punish a player for one bad day; our own FARM.md research
chose "fair, not punishing" for timers, free runs and the Day card, and a reset is the strongest reason to quit after
a break); date-locked calendars; a paid or pass-only row (the vision rule is no paid power and the same for everyone);
VIP-scaled rewards (Arena equality and fairness).

## The design

- **Track:** 7 steps, looping. The step is `claims % 7`; the window says "week N" (`floor(claims / 7) + 1`).
- **Claim:** once per Bangkok day by the server's clock (`bkDay(Date.now())` on the server). The client never sends a
  day, a step or a time; extra fields are ignored. The handler is synchronous, so 8 claims at once pay once (security
  check). A second claim the same day is `409 claimed`.
- **Missed day:** the track waits at the same step. No reset, no catch-up of missed days.
- **Where it lands:** wood / ore / crystal / ticket into the town (made if the player has none yet, under the
  per-address new-town limit), stardust onto the player record. A reward may go past the warehouse cap (like the Day
  card's crystal). A ticket goes into the bag while it has room (TICKET_HOLD 8); with a full bag the ticket's craft
  materials (30 wood + 20 ore) come instead, so nothing is lost and the hold still holds.
- **Arena equality:** nothing here enters a fight. A ticket only lets a player start a Ranked run, and every player
  gets the same one. The unit test checks that a claim leaves runs, saved builds, stores, Ranked offers and the Tower
  untouched.
- **UI:** a Today row "Moon Gift: day N/7" with the chest art, a pulsing dot, today's gift and a pink Claim button. It
  is the second row (after an open run's day), counts in Today's badge, and on phones a dot sits on the nav's town
  button while the idle card is open. Claim opens the week window: day N's tile is stamped (a check that lands with a
  bounce) and what it paid rises in big icons; the town is fetched again after the stamp has played (1.5 s), so the
  top bar counts it then. After the claim the row sinks to the done rows: "claimed · tomorrow: … · see the week"; the
  window then shows a countdown to the next gift. Escape / the close button / a tap outside close it; Enter claims or
  closes. Reduced motion turns the animations off.
- The Day card keeps working in the sim (it cannot change without a Rust re-port); on the server game its Today row
  gives its place to the Moon Gift and the window's footer shows its count.

![Today row on a phone](img/daily-gift-phone-row.webp) ![After the claim on a phone](img/daily-gift-phone-claimed.webp)

![After the claim on PC](img/daily-gift-pc-claimed.webp)

## The numbers

| Step | Gift | Why |
|---|---|---|
| 1 | 40 wood | a new town starts with 30 wood and repairs its first ruin with it; day 1's gift pays most of the second repair (30) at once |
| 2 | 30 ore | ore is the Lv2 upgrade's short part (60 wood + 40 ore) on day 2 |
| 3 | 20 stardust | about one Casual Sprint run (3 wins: 33 × 0.5) |
| 4 | 60 wood + 40 ore | two crafted tickets' worth (30 + 20 each), or a whole Lv2 upgrade |
| 5 | 1 crystal | the scarce key: half a day of shrine work; Lv3 needs 1 |
| 6 | 30 stardust | |
| 7 | 1 Ranked ticket + 2 crystal + 50 stardust (the chest) | about 2.5× any other day |

A week of gifts: 100 wood, 70 ore, 3 crystal, 100 stardust, 1 ticket. Against what a player makes anyway:

- **Town:** one hero at a Lv1 landmark makes 6 wood / 4 ore an hour (+25% with the line that fits) and 1 crystal per
  12 h; a starter town with 1 slot each and two collects a day (12 h storage) brings in roughly 1,000-1,250 wood,
  700-850 ore and 14 crystal a week (half that while a landmark is still a ruin). The gift adds about 10% wood/ore early on and much less later (Lv3+ has 3 slots per landmark):
  a welcome, not a second job. Crystal +3 a week (+2 from the Day card) is about a fifth more of the key resource.
- **Stardust:** a finished Classic run pays 5-160 (Ranked ×1.2, Casual ×0.5); adopting the first hero costs 300. The
  gift's 100 a week is a few Casual runs, about a third of the first adoption: it helps, playing is still the way.
- **Tickets:** every day already brings 1 free Ranked ticket (bank 3); the gift adds 1 a week (+14%). Same for every
  player, and a full bag gets the materials instead.
- **Duel:** the day's duel pays 12 / 5 wood; a gift day is worth several duels, because it is the reason to open the
  game, and the duel is the reason to stay two minutes.

All numbers are in `src/shared/daily.ts` (one table for the server, the town and the tests).

## Open for the owner

1. Merge the Day card into the Moon Gift (one 7-day thing instead of two): needs a sim change + Rust re-port (JJ).
2. Port to chain mode (a `claim_daily` instruction on the Profile, or the server pays into the chain town).
3. Numbers: a bigger chest (e.g. an egg or a cosmetic) or a monthly 28-day board on top, once we see the
   `daily_claim` events (`gap` says how often players miss days).
4. A "welcome back" bonus after a long break (Clash of Clans' 4× returning-player Star Bonus) instead of streaks.
