# Town progression: ruins, looks by level, moments

Owner boards "Town stages", "Town season" and "Moments" (design canvas, 2026-12-01). Built 2026-12-01 (branch
`feat/town-progression`). The rule (ruins, repair costs) is in `docs/design/FARM.md` "Ruins". This note covers what
the town shows.

## Looks by level (`src/web/features/town/townLooks.ts`)

| Look | Levels | Art |
|---|---|---|
| ruin | Lv0 (new town), or damaged by the season calamity | `td-<b>-ruin.webp` |
| repaired | Lv1-4 | `td-<b>-repaired.webp` (scaffolding, faded) |
| complete | Lv5-14 | `td-<b>.webp` (the original sprite) |
| gold | Lv15-24 (output ×2) | `td-<b>-gold.webp` |
| moon | Lv25+ (output ×4 and more) | `td-<b>-moon.webp` |

- Gold and moon follow the real ×2 steps of the incremental layer (`levelMult` in `src/sim/farm.ts`: ×2 at Lv15, ×4 at
  Lv25), so a new look always means "output ×2". Decided (owner, 2026-12-01): keep Lv15 / Lv25. The design board's
  Lv10 / Lv20 is superseded: moving the doubling there failed farm-sim's 13-26 h-per-level target for every kind of
  player, and the looks alone at Lv10 / Lv20 would show "output ×2" where output does not double.
- The shrine stops at Lv5 (v5.1), so it never goes past complete; its gold and moon art is generated but not shipped.
- Only lumber, mine and shrine have levels. The other landmarks keep one look.

## On the map (`townScene.ts`)

- A producer sprite stays hidden until the farm arrives (no flash of the complete building before a ruin; it shows the
  complete one after 2.5 s if the server cannot be reached). Each look's texture is fetched the first time it is shown.
- A level tag on each producer's left shoulder, filled with the look's colour ("Ruin" grey, lilac, cream, gold, moon violet).
- A mint "Upgrade!" / "Repair!" tag bounces above it when the next level can be paid. Both tags open the landmark's window.

## Moments (`townMoments.ts`)

- **Upgrade** (about 2.3 s, a tap anywhere skips to the end): the cost flies in from the resource bar, dust and three
  hammer taps ("tap tap") while the building squashes, the new look is revealed with a glow and sparkles, a big tag rises
  ("Repaired!", "Lv15! output x2", "Lv3!", "new look!"), and the heroes working there jump (`TownLife.cheer`). Moments in
  a row queue.
- **Collect**: up to 6 pooled resource icons fly from the ready bubble to the resource's pill in the HTML bar, which bumps
  (Web Animations, no stylesheet) when the first one lands. This adds to the existing pop of `TownLife.collected`.
- Budget (RIGS.md): 10 pooled flyers, one hammer, one glow, one tag, all made once; transforms and opacity only.
  Low tier: no dust, 1 icon per resource. Reduced motion: no flight, hammer, squash or dust; the look swaps and the tag shows.
- Check hook: `__townLv('lumber', 15)` in the console shows a landmark at another level (display only) and plays the moment.

## Not built (from the boards)

Restoration % and milestones (town-screen worker), looks for the other 5 landmarks, a town thumbnail on the profile,
"N levels to the gold look" bar in the window.
