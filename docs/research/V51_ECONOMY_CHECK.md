# v5.1 economy check (build plan task 17)

`tools/sim/economy.ts` plays a 42-day season (6 weeks), day by day, for 300 players of each of three kinds, with the
numbers in the code on 2026-11-30:
- **Town:** rates and costs from `src/sim/farm.ts`. Heroes fill the landmarks round-robin, shrine first.
- **Stardust per run:** `routes/meta.ts`.
- **Seal tray, stash and Moonstone:** `src/shared/vault.ts`.
- **Crafting:** `src/shared/craft.ts`.
- **Tower ore and weekly Moonstone:** `routes/tower.ts`.

It is an accounting model, not a fight sim. Run wins (a clipped normal around a mean) and the chance a geared team
clears F20 are inputs [I]. Seeds 1-3 give the same results within a few percent.

```
npx tsx tools/sim/economy.ts 1 300
```

## Player kinds

| Kind | Ranked / Casual runs a day | Collects a day | Counted climbs a day | Mean wins | F20 clear chance (geared) |
|---|---|---|---|---|---|
| free 1 h/day | 3 / 1 | 2 | 1 | 5 | 8% |
| casual 20 min/day | 1 / 1 | 1 | 0.5 | 4 | 3% |
| heavy 3 h/day | 3 / 6 | 3 | 1 | 6 | 18% |

## Results at week 6 (medians)

| Kind | Stardust | Crystal | Wood | Ore | Heroes | Seals | Moonstone earned (season) | Moonstone a week |
|---|---|---|---|---|---|---|---|---|
| free 1 h/day | 1,295 | 138 | 490 | 2,063 | 8 | **30 (stash full from week 5)** | 3 | 0.44 |
| casual 20 min/day | 325 | 104 | 138 | 3,630 | 5 | **30 (week 6)** | 0 | 0.07 |
| heavy 3 h/day | **4,155** | 135 | 717 | 3,998 | 9 | **30 (week 5)** | 6 | 1.0 |

## Against the v5.1 targets

| Target (v5.1 Core loop, playtest day 7) | Result | |
|---|---|---|
| Stardust stock under 3k | Free 1.3k and casual 0.3k pass. Heavy reaches 4.2k once every hero is adopted (nothing left to buy with stardust) | ✗ heavy |
| Crystal under 150 | 104–139 | ✓ (close) |
| Stash about 8, never blocks | **Full (30) by week 5 for every kind**: 1 claim a day and nothing removes Seals | ✗ |
| About 1.3 Moonstone a week for a daily climber once F20 is reached | 0.44 a week for the free player (0.07 casual, 1.0 heavy): the F20 clear chance [I] is the lever | ✗ |
| Unsold Moonstone under 2 per player | Free players earn 3 a season, so this holds even with no market | ✓ |

## What it says

1. **Seal merge 3→1 and dissolve are P0 in the design but not built.** Without them the stash fills by week 5 and
   later Seal offers just wait. This is the biggest gap. Next build step: merge 3 Seals of a line into 1 (+1 roll, cost
   1 crystal) and dissolve (50% of the stardust paid back).
2. **Heavy players run out of stardust sinks** after the 10th hero. Merge (above) and Crack with stardust as a second
   price would absorb it; the owner should pick.
3. **Moonstone is scarce for free players** (0.44 a week against about 1.3). Levers, cheapest first:
   - make F20 easier for a geared team (Tower floor scaling, `FLOOR_SCALE` in `src/sim/tower.ts`);
   - give a bound piece at F15;
   - keep F25 (P1 floors) for the second piece.
   The harness (`tools/sim/tower.ts`) has bot teams clearing F20 in 0-11% of climbs.
4. **Crystal is right at the line.** Players reach 135-139 by week 6 because the shrine is capped at Lv5. Adoption and C
   Seals spend it. Merge at 1 crystal would pull it under.
5. **Wood is the tight town resource** (upgrades, tickets, Kit and supplies all want it), ore piles up to 2-4k. Kit T2
   could move from 120 ore + 60 wood toward more ore.

The [I] inputs (wins, F20 chance) and the player kinds are guesses until the playtest. Re-run with the measured
values from `/admin` → v5.1 after day 7.
