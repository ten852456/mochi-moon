# Moon Points, rank tiers and titles

Owner decisions 2026-12-01 (design board "Rank-ladder", "Leaderboard", "Versus", "Rank-up", "Profile",
"Tower-floor"): a visible season number and tiers, yes; titles, yes; numbers are a first proposal, tuned later.
Everything here is **cosmetic**: nothing reaches a fight (arena equality). Matchmaking keeps the hidden per-run rating
(`src/server/routes/fight.ts`).

All numbers live in one file: `src/shared/rank.ts` (the server decides, the browser explains).

## Moon Points (แต้มจันทร์)

- Only **Ranked** runs move them, once per finished run (`POST /api/run/finish`), by the wins the server saw
  (a guided-tutorial win does not count):

  | Wins | 0–2 | 3–4 | 5–6 | 7–9 | 10 |
  |---|---|---|---|---|---|
  | Points | −30 | 0 | +40 | +80 | +150 |

- **Season start boost:** positive points ×2 on the season's first day, sliding to ×1 over 14 days (losses never
  boosted). The season starts at `SEASON_START` (ISO date, env) or else at its first Ranked finish (`db.seasons`).
- The table is shown on the Ranked mode button on the hero pick (before a ticket is spent), on the leaderboard and
  on the profile ladder.

## Tiers and checkpoints

| Tier | Starts at | Steps |
|---|---|---|
| เสี้ยวจันทร์ Crescent | 0 | I–III (200 each) |
| ครึ่งดวง Half Moon | 600 | I–III |
| ข้างขึ้น Waxing Moon | 1,200 | I–III |
| เต็มดวง Full Moon | 1,800 | I–III |
| จันทราสีเลือด Blood Moon | 2,400 | – |
| ราชันจันทรา Moon Sovereign | Blood Moon points **and** a place in the season's top 30 | – |

- A tier's start is a **checkpoint**: once reached (the season peak), points never fall below it this season.
  Steps (II, III) are not checkpoints. Points never go below 0.
- A new step or tier plays the rank-up ceremony (`features/records/rank.ts` `rankUpHTML`); a tier's first time in
  the season also gives its **name-plate frame** (shown on the name card, the VS intro and the podium).
- A new season (`SEASON` env) starts everyone at 0 (the old record is ignored, not deleted).
- Emblems are moon phases drawn in CSS (`styles/rank.css`) and, in the VS intro, with Phaser graphics: no images,
  so they stay cheap on low-end phones.

## Titles (ฉายา) and badges

Titles are earned this season and picked on the profile (one shown; none picked yet = the best earned):

- Tower first clears: F5 ผู้ปราบเมือก Slime Slayer, F10 ผู้ทลายประตูหิน Gatebreaker, F15 ผู้ดับโคมวิญญาณ
  Lantern Snuffer, F20 ราชันยอดจันทรา King of the Moon Peak.
- Tiers reached: Half Moon … Blood Moon, and Moon Sovereign while in the top 30.
- Season place, held while there: top 1000, top 100, top 10.

Badges (3 slots on the name card, picked on the profile): season best rank, Tower best floor, 10-win runs,
best win streak, season place. `POST /api/profile/look` keeps only titles and badges the player has earned.

## Where it shows

- Leaderboard (`?period=moon|day|tower`): tabs Ranked / Today / Tower, a podium with avatar, name, title and tier,
  rows with the tier moon and title, the player's own row pinned at the bottom with the points to the next title
  place ("อีก N แต้มติด 100 อันดับ"). Reached from the town's rank pill (one tap) as well as the notice board.
- Profile: the name card (what others see in VS), the ladder with the checkpoint, title picker, badge showcase,
  stats (runs, 10-win runs, best streak, Tower best), most played heroes.
- VS intro: title over the name and a strip with the tier moon, tier name and badges on both sides
  (the fight response's `cards`; an AI opponent has none).
- Run end: a Moon Points line under the receipt.

## To tune later

The table, the boost length, tier starts, the step size, `KING_TOP` and the title places are all in
`src/shared/rank.ts`; `tests/rank-check.ts` checks their shape (no gaps in the table, checkpoints hold, top-30 tier).
