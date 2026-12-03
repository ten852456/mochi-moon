# Town map zoom (2026-12-02)

Owner: first "make the map zoom out too", then (after seeing a far, wide landscape on staging) "the map is too big;
look into performance; panning must be seamless and not laggy; keep the theme of being on the moon; zooming out only a
little, enough to see the whole map and what is around it without the screen's UI covering it". This note is the
second version; the first one (PR #52: 2.5× past the whole town, forest, river and sea, clouds, pins) never went live.

## What the player gets

- **Zoom** with a pinch (touch), the mouse wheel or a trackpad pinch (ctrl + wheel), the +/− buttons on the map, or
  the keys + / − / 0 (0 = the default view). It zooms around the fingers or the cursor (buttons and keys: the middle),
  eased; with reduced motion it jumps. The zoom is kept in `localStorage` (`mochi.townZoom`); the default view (1×)
  is the one the town had before.
- **Farthest view**: the whole town plus a little of what is round it (20 world units, 70 above it for the horizon),
  inside the part of the screen the HUD leaves free. It is computed for each screen: `freeArea()` (townWorld.ts) reads
  the boxes of the top bar, the cards, the nav, the +/− buttons, the tip and the folds, and picks the empty rectangle
  of the map where the town fits biggest. A view at the farthest zoom stays there when that area changes (a card
  opens, the phone turns). A saved zoom past the limit is brought in. Zooming out drifts to that place, so the town
  always arrives clear of the UI. At the farthest view a drag moves the map a little (40 units).
- **Closest view** unchanged: 1.3× the default, never past 3.6 CSS px per world unit (the canvas holds 2 px per unit,
  1.5 on the low tier: past that, text and art turn soft).
- **The moon round the town**: pale lavender dust with craters, rocks and darker plains, a curved horizon with a starry
  sky and a blue world over it. **The town stands on that same ground** (2026-12-02, owner: "the outside is the moon but
  the inside is ordinary grass; they should be the same"): no grass, no meadow flowers; moon dust, small craters,
  crystals, glowing sprouts and moon plants, a moonlit pool, pale paths and yards. The pink trees and the buildings are
  as they were. The land wears the town's night tint.
- **Same town at every zoom**: names, bubbles, heroes and townsfolk stay (nothing swaps, so nothing pops). Only the
  wide HTML "free · send a hero" bubbles stand down below 1 CSS px per world unit, where they would pile up.
- **Pan limits** follow the zoom: at 1× and closer, the canvas edges (as before); zoomed out, every edge of the town
  can be brought into the free area. At every zoom the bottom can be dragged up by what the buttons along it cover, so
  the rooms at the bottom corners come clear (the land shows there). A pinch never counts as a tap.

## How it is built

- `src/web/app/layout.ts` places the canvas over the town's slot. The Phaser camera never changes, so zooming redraws
  no texture. Two paths:
  - `placeStage()`: the full placement (reads the slot and the HUD, sizes the canvas, Phaser refreshes its input
    bounds). On a render, a resize and at the end of a gesture.
  - `moveStage()`: every frame of a drag, a pinch or an eased zoom. It reads nothing from the page and writes
    transforms only: `translate3d` on `#stage` (whole device pixels), and mid-zoom a `scale` on the canvas inside (not
    on `#stage`: Phaser watches its parent's size and would resize the canvas). The end of the gesture lays it out once.
- `src/web/features/town/townWorld.ts`: the land (one canvas under the town's, moved by one transform), its painting,
  the free area, the buttons and keys. `LAND` (1600×780 units) is painted at 1 px per unit (0.75 on low); past it
  (tall, narrow free areas only) the layer's plain sky and dust colours show.
- `src/web/features/town/moonGround.ts` paints the ground for both: `paintMoonGround(c, rect)` places every crater,
  speck, crystal and sprout in world units from fixed seeds and draws what reaches into `rect` (the town's canvas or
  `LAND`), so the two pictures match and the canvas edge needs no mask. Nothing is placed on a road, plot, the plaza or
  the pool, or under a tree, plant or rock. Roads, plots and the pool that reach past the canvas are painted on the land
  too (`paintBuilt()`), and so are the trees the edge would cut (`paintEdgeDeco()`). Both have to be painted the same
  way: change the ground in `moonGround.ts` only.
- **Painting** runs in idle time after the town is up, in small steps (`paintLand()` is a generator), so it is done
  before anyone zooms out. Someone faster than that gets the rest painted at once.
- The HTML bubbles over the map (`placeBubbles()`, townHud.ts) are placed from the map's numbers with `translate`;
  while the map moves nothing is read or rebuilt. The 20-second farm redraw waits until the map stands still.
- The night-sky layer (`#ambient`, about 35 animated layers) is off while the town is up: the map and the cards cover
  it (only the phone's thin gaps round the Today card showed it).

## Performance

Measured 2026-12-02 with the RIGS.md method (Playwright, CDP 4× CPU throttle, rAF pinned to 60 Hz), this time **while**
panning and zooming, two runs each, mean of the runs (worst = the worst frame of both). Every row is in the pull request.
Headless Chromium on a desktop GPU (the throttle slows the CPU only) is not a real phone.

Panning (p95 frame ms / worst frame ms / dropped frames of about 600 / main thread ms per second):

| | v0.0.6, 1× | PR #52, 1× | this, 1× | PR #52, farthest | this, farthest |
|---|---|---|---|---|---|
| 390×844 high | 21.9 / 90 / 19 / 896 | 21.5 / 53 / 13 / 879 | 18.9 / 35 / 6 / 569 | 32.3 / 52 / 107 / 962 | 18.5 / 21 / 0 / 479 |
| 390×844 low | 19.5 / 36 / 3 / 525 | 19.6 / 37 / 4 / 516 | 18.8 / 36 / 5 / 457 | 23.8 / 87 / 39 / 627 | 18.9 / 23 / 0 / 377 |
| 844×390 high | 19.0 / 38 / 4 / 749 | 19.1 / 34 / 7 / 745 | 18.5 / 31 / 2 / 385 | 27.8 / 40 / 67 / 943 | 18.8 / 23 / 0 / 399 |
| 844×390 low | 18.8 / 38 / 6 / 412 | 18.8 / 38 / 5 / 383 | 18.6 / 34 / 7 / 368 | 21.1 / 25 / 1 / 506 | 18.6 / 26 / 1 / 369 |
| 1280×720 high | 24.7 / 48 / 28 / 885 | 22.0 / 71 / 20 / 824 | 18.2 / 34 / 4 / 555 | 28.4 / 40 / 70 / 990 | 20.3 / 25 / 1 / 558 |
| 1280×720 low | 18.6 / 32 / 4 / 394 | 18.7 / 34 / 4 / 368 | 18.1 / 36 / 4 / 367 | 22.3 / 30 / 10 / 544 | 17.9 / 24 / 0 / 362 |

What the numbers showed, and what was done:

- **The first zoom out** blocked the main thread for 159-345 ms (the landscape painted on the spot, 2-6 long tasks).
  Now it is painted in idle time: worst frame 18-27 ms, no long task. The idle steps under 4× throttle: 28 steps, about
  130 ms in all, the longest 24 ms.
- **Zoomed out** style and layout work rose from 8-31 ms/s at 1× to 105-145 ms/s on the low tier (pins, vignette,
  clouds, a layout per move). Now 13-16 ms/s.
- **High tier** was near the limit before any zoom existed (635-756 ms/s standing still): the animated night sky behind
  the map. Off in the town: 257-440 ms/s.
- **Layers**: 40-50 drawn layers on high → 5-12. Their size at the farthest view (390×844, DPR 3) 226 → 81 MB
  on high and 91 → 62 MB on low; 1280×720: 44 → 16 and 17 → 14. The land canvas itself: 6.0 → 4.8 MB (2.7 on low). It is
  held from boot instead of from the first zoom out.
- **Not better**: on the low tier, panning at 1× is the same as v0.0.6 within the noise (5 / 7 / 4 dropped frames
  against 3 / 6 / 4). Flicks at the farthest view cost a little more main thread than PR #52 on low (304-329 ms/s
  against 250-301), because heroes and townsfolk now stay on screen there; the frames are not slower (p95 17.8-20.4 ms).

## Checks

- `tests/e2e/e2e.mjs` (town section): − to the farthest view (the town's canvas clear of every HUD box, the land up), a
  drag there, + to the closest, at the three viewports; the page still fits.
- `window.__townView()` (limits, zoom, scale, free area) and `window.__townZoom(k)` for checks and the console.
