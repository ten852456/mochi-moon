# Tower balance: harder floors (2026-12-10)

Owner, 2026-12-09: "the Tower is too easy; make it harder". Keep the first 5 floors friendly (JJ is making their
rewards clearer; rewards are not touched here). Server game first; the Rust engine / chain game is left for JJ.

Code: `src/sim/tower.ts` (`FLOOR_HP`, `FLOOR_ATK`), harness `tools/sim/tower-curve.ts`, tests in
`tests/tower-check.ts`.

## What other games do

| Game | How the climb gets hard | What we take |
|---|---|---|
| Genshin Impact, Spiral Abyss ([wiki](https://genshin-impact.fandom.com/wiki/Spiral_Abyss/Floors)) | Floors 1-8 are a warm-up; from floor 9 enemy levels jump about 6-8 levels a floor (72 → 100), and the top floor also gets extra enemy HP (×2.5, ×3.75 in late 2025) | a gentle start, a steeper second half, and **one top floor with its own big multiplier** |
| AFK Arena, King's Tower ([patch notes](https://www.afk.global/afk-arena/patch-notes/1-194)) | Every floor is harder; players stop at walls and come back with more power. Each update adds 50 floors and **eases the old top block** where most players were stuck | walls on the boss floors, and tune by where players stop (the clear rate per floor), not by feel |
| Slay the Spire (act bosses, Ascension) | Three acts, each ends in a boss that stops most weak decks; Ascension adds difficulty only for players who choose it | the zone boss is the wall of its zone; a team should feel the 5-floor zones |
| Hades (Heat) | The base game is beatable; the hard part is opt-in | the top of the Tower is for the best teams; the middle is where most players spend their climbs |

What we skip: more floors (20 stay, the screens and rewards are built for 20), harder modifiers or new monster moves
(those are fight rules: they would need a Rust port and change what players have learned), and power you can buy.

## Measure first

`npx tsx tools/sim/tower-curve.ts [days=10] [teams=60]` climbs 10 daily towers with realistic teams on the live rules
(rules 2: Kit, no equipment; Full band, which pays a counted climb). A Hero Book Save only comes from a Classic run, so a
team's builds are bot builds at the end of a run:

| Profile | Builds | Kit | Seals | Supplies |
|---|---|---|---|---|
| casual | a 3-5 win run: day 7, normal bot | none | D5 on one hero | 1 Ration |
| typical | a 6-8 win run: day 9, normal bot | T1 | C6 of each hero's line | 2 Rations, 1 Spare Heart |
| tester | the test account's Saves (day 9 hard bots): what the owner plays | T2 | C7 | 2 + 1 |
| strong | a 10-win run: day 12, hard bot | T2 | C8 | 2 + 1 |
| best | the 5 tuned archetypes + the 3 best trios of a search over all 120 (`--best`), day 12 hard | T3 Attuned | C10, mutated | 2 + 1 |

Random teams are 3 different heroes, the most HP in front. 600 climbs per profile (240 for best).

### Before (+5% HP, +3.5% damage a floor)

| Profile | Median | F5+ | F10+ | F15+ | **Clears F20** |
|---|---|---|---|---|---|
| casual | F4 | 41% | 4% | 0% | 0% |
| typical | F9 | 99% | 37% | 6% | 1% |
| tester | F11 | 100% | 65% | 22% | 5% |
| strong | F16 | 100% | 95% | 57% | **20%** |
| best | F20 | 100% | 99% | 93% | **77%** |

What was wrong:

1. **The top was easy for a good team.** Strong teams cleared F11-F19 at 88-96% a floor and F20 one climb in five;
   the best teams cleared everything three times in four. On the old floors every trio in the `--best` top 12 cleared
   F20 on every test day.
2. **F16-19 were easier than F11-15** (clear rates 85-94% against 77-87%): the heal after F15 refills the team and the
   monsters only grew 5% a floor.
3. **F5 stopped casual teams**: the Big Slime let only 42% of them through, the opposite of a friendly start.

## Target curve

| Profile | Median | F5+ | F15+ | Clears F20 |
|---|---|---|---|---|
| casual | F5-6 | ≥ 65% | 0% | 0% |
| typical | F9-10 | ≥ 97% | ≤ 5% | 0% |
| tester | F10-11 | 100% | 10-15% | ≤ 1% |
| strong | F14-15 | 100% | 40-45% | ≤ 5% |
| best (maxed, meta) | F18-19 | 100% | 85-90% | ≤ 25% |

And: F1-4 stay as they were; every zone boss (F5, F10, F15, F20) is the hardest floor of its zone; F16-19 are harder
than F11-15; fights stay short (normal floors 6-20 s, bosses under a minute for teams that clear them).

## The change

Only the per-floor monster multipliers (HP and damage). Monster designs, moves, modifiers, the stagger bar, Seals,
Kit, supplies and rewards are unchanged.

| Floor | 1 | 2 | 3 | 4 | **5** | 6 | 7 | 8 | 9 | **10** | 11 | 12 | 13 | 14 | **15** | 16 | 17 | 18 | 19 | **20** |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| HP before | 1 | 1.05 | 1.1 | 1.15 | 1.2 | 1.25 | 1.3 | 1.35 | 1.4 | 1.45 | 1.5 | 1.55 | 1.6 | 1.65 | 1.7 | 1.75 | 1.8 | 1.85 | 1.9 | 1.95 |
| HP now | 1 | 1.05 | 1.1 | 1.15 | **0.9** | 1.3 | 1.36 | 1.42 | 1.48 | 1.55 | 1.75 | 1.85 | 1.95 | 2.05 | 2.15 | 2.4 | 2.55 | 2.7 | 2.85 | **3.1** |
| Damage before | 1 | 1.035 | 1.07 | 1.105 | 1.14 | 1.175 | 1.21 | 1.245 | 1.28 | 1.315 | 1.35 | 1.385 | 1.42 | 1.455 | 1.49 | 1.525 | 1.56 | 1.595 | 1.63 | 1.665 |
| Damage now | 1 | 1.035 | 1.07 | 1.105 | **0.95** | 1.2 | 1.25 | 1.3 | 1.35 | 1.4 | 1.5 | 1.57 | 1.64 | 1.71 | 1.78 | 1.95 | 2.03 | 2.11 | 2.19 | **2.3** |

The F5 number is below F4 because the Big Slime is a boss (its own HP is much bigger than a normal monster's): it is
still the hardest floor of the first zone, but casual teams get through it 69% of the time instead of 42%.

### After

| Profile | Median | F5+ | F10+ | F15+ | **Clears F20** |
|---|---|---|---|---|---|
| casual | F4 → **F6** | 41% → **69%** | 4% → 3% | 0% | 0% |
| typical | F9 → F9 | 99% → 100% | 37% → 33% | 6% → **2%** | 1% → **0%** |
| tester | F11 → **F10** | 100% | 65% → **58%** | 22% → **12%** | 5% → **0%** |
| strong | F16 → **F14** | 100% | 95% → 92% | 57% → **42%** | 20% → **3%** |
| best | F20 → **F19** | 100% | 99% | 93% → 88% | 77% → **25%** |

Clear rate per floor (cleared / reached, %), after; before in brackets for strong:

| Floor | 1-4 | 5 | 6-9 | 10 | 11-14 | 15 | 16-19 | 20 |
|---|---|---|---|---|---|---|---|---|
| casual | 99-100 | 69 | 65-80 | 15 | 25-71 | 0 | - | - |
| typical | 100 | 100 | 90-99 | 40 | 70-75 | 24 | 60-100 | 0 |
| tester | 100 | 100 | 98-100 | 60 | 75-84 | 56 | 80-84 | 0 |
| strong | 100 | 100 | 100 | 92 (96) | 88-92 (88-96) | 72 (84) | 78-88 (90-94) | 20 (51) |
| best | 100 | 100 | 100 | 99 | 97-99 | 95 | 93-98 | 36 |

Median seconds of a cleared fight, after (before): normal floors 6-19 s (6-19 s), F10 18-51 s (18-50 s), F15 15-24 s
(13-20 s), F20 21 s for strong and best teams (16-18 s). The full tables print with the harness.

The five archetypes of the older harness (`npx tsx tools/sim/tower.ts 7 40`, Fair band, day 9 bots, C7, Kit T2):
medians freeze F14 → F12, bulwark F14 → F13, burst F14 → F13, gold F12 → F10, rot F8 → F8; F20 clears 0-2% → 0%.

## v3: harder again (2026-12-24)

Owner: "make tower balance more hard to climb". F1-5 stay (casual teams still pass F5 69% of the time); F6+ are higher
and steeper. Numbers: `FLOOR_HP` / `FLOOR_ATK` in `tower.ts` (F10 ×1.85 / ×1.55, F15 ×2.75 / ×2.08, F20 ×4.4 / ×2.85);
the v2 table stays as `FLOOR_HP_V2` / `FLOOR_ATK_V2` for chain seasons made by a v2 program (`floorsFor(…, { v: 2 })`).
`npx tsx tools/sim/tower-curve.ts 10 60` (v2 → v3):

| Profile | Median | F10+ | F15+ | Clears F20 |
|---|---|---|---|---|
| casual | F6 → F6 | 3% → 1% | 0% | 0% |
| typical | F9 → F9 | 33% → 22% | 2% → 1% | 0% |
| tester | F10 → F9 | 58% → 48% | 12% → 6% | 0% |
| strong | F14 → F13 | 92% → 85% | 42% → 26% | 3% → 1% |
| best | F19 → F19 | 99% → 97% | 88% → 81% | 25% → 12% |

Equipment (rules 3, `--gear`): the first `FLOOR_CURVE` was far too easy (8 days × 30 teams: strong T2 teams cleared F20
77% of the time, best T3 teams 97%). Retuned: typical T1 F12, tester T2 F14, strong T2 F16 (F20 3%), best T3 F19 (F20
33%). A team with no equipment stops at F9, so equipment is what carries a player past F10.

## Versions, the board and the chain

- `TOWER_FIGHT_VERSION` 1 → 2 (`towerFight.ts`). A saved climb stores each floor's monster numbers, so old climbs still
  replay exactly. `SIM_VERSION` (the Arena) is unchanged.
- The Tower board starts fresh: rules 2 now score on `<season>@v2.1` (`store.ts`), so climbs on the easier floors do not
  sit above the new ones. The last board is kept in the store as before (one older board).
- **Chain game: not ported (left for JJ).** The Rust engine (`onchain/engine/mochi-engine/src/tower_data.rs`) still has
  the v1 numbers, so the chain game keeps them too: `towerChain.ts` asks `floorsFor(…, { v1: true })`, and the browser
  replay of a chain climb matches the program. To port: run `npm run ts-to-rust` (the floor numbers are generated data,
  `FLOOR_HP_P` / `FLOOR_ATK_P`; no rule changes by hand), rebuild and upgrade the program, then drop the `v1` option.
  CI's parity job regenerates the data itself, so it passes before the port.
- Rules 3 (equipment, still off) keeps the v1 scale under its own `FLOOR_CURVE`, which was tuned with equipment on top
  of it. Re-tune it with the gear harness when equipment is switched on.

## For the owner

- **Mid-season change.** Earlier notes say "buff, not nerf, mid-season; big changes at a season reset". This change is
  a nerf you asked for, and it starts a fresh Tower board. If you prefer, hold the merge until the next season.
- The profiles are bot builds, not real players. Once players climb, read where counted climbs stop (the board and
  telemetry) and move the table: a floor that stops far more players than its neighbours is a wall to ease, as AFK
  Arena does.
- Not touched: rewards (F1-5 are JJ's), monster designs, modifiers.
