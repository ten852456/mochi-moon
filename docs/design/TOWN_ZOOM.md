# Town map zoom (2026-12-02)

Owner: "make the map zoom out too", then "I want to see it from higher up and farther than this".

## What the player gets

- **Zoom** with a pinch (touch), the mouse wheel or a trackpad pinch (ctrl + wheel), the +/− buttons on the map, or
  the keys + / − / 0 (0 = the default view). It zooms around the fingers or the cursor (buttons and keys: the middle),
  eased; with reduced motion it jumps. The zoom is kept in `localStorage` (`mochi.townZoom`); the default view (1×)
  is the one the town had before.
- **Limits**: the closest is 1.3× the default view, but never past 3.6 CSS px per world unit (the canvas holds 2 px per
  unit, 1.5 on the low tier: past that, text and art turn soft; a 1920×1080 screen is near it at 1×, so it gets
  little extra). The farthest is 2.5× farther than "the whole town with a small margin" (6% each side), also never
  bigger than the painted world.
- **Farther out**, the town sits small in a moonlit landscape painted around it (the town's grass, forest all round,
  lavender hills behind, a river, the sea in front with moonlight on the water, low mist, the night closing in at
  the world's edge). The canvas edge is feathered (CSS mask) into a meadow of the town's own grass, so no map edge
  shows. The landscape wears the town's night tint.
- **The overview look** ("higher up"): the iso sprites are painted at one angle, so there is no real camera tilt.
  Instead, from the default view to the farthest: a soft vignette, thin cloud wisps that pass under the camera
  (they move faster than the town when panning), and the landscape moving a little slower than the town (parallax).
  Names, level tags and ready bubbles turn into small round pins (an icon per landmark; a gold dot = something to
  collect or an egg ready to hatch (on the hall), a mint dot = can upgrade or unlock; a tap zooms back in around it and does what tapping the landmark
  does). Heroes, townsfolk, pups and fireflies hide and stop updating. Pins come when names get too small to read
  (< 1 CSS px per world unit) or past 70% of the way out; heroes hide below 0.8 px per unit or past 85%. Sprites
  are never squashed or skewed.
- **Pan limits** follow the zoom: at 1× and closer, the canvas edges (as before); zoomed out, a rect that widens from
  the canvas to the whole painted world. A pinch never counts as a tap (map input is off from the second finger until
  every finger is up, the way a drag already worked); one finger left over after a pinch does not start a drag.

## How it is built

- `src/web/app/layout.ts` already placed the canvas over the town's slot with CSS and panned it by moving the canvas.
  Zoom is the same: the canvas element's CSS size changes (cover scale × zoom). The Phaser camera never changes, so no
  texture is redrawn and every scene's coordinates stay as they were. While a pinch or an eased zoom runs, layout.ts
  sizes the canvas itself and Phaser refreshes its input bounds once at the end (as after a drag).
  `setPanWorld()` gives the slot its world (extent, limits, storage key), `setPanZoom()` / `panZoomBy()` zoom,
  `stageView()` tells HTML laid over the map where the canvas is now.
- `src/web/features/town/townWorld.ts` owns everything around the canvas, as HTML inside `#stage-clip`: the
  landscape (one canvas, painted once at 0.4 px per world unit the first time the player zooms out past 1×, then only
  moved with a CSS transform), the night tint over it, the cloud layer (one baked 640 px tile, repeated, moved by
  transforms, drifting with a CSS animation), the vignette, the pins, the buttons and keys. It tells the scene when
  to swap names for pins and to hide the life layer (`TownScene.setOverview`, `TownLife.setFar`).
- HTML that follows the map (the "free · send a hero" bubbles, the tutorial spotlight, the collect icons flying to the
  bar) reads the canvas's screen rectangle, so it follows the zoom on its own; the bubbles stand down while pins are up.

## Performance

- Zoomed out the GPU composites a scaled canvas, the landscape and (medium / high) the cloud layer; the main thread
  does less than at 1× (the life layer stops). Low tier: no clouds, no parallax. Measured with the RIGS.md method
  (Playwright, CDP 4× CPU throttle, rAF pinned to 60 Hz): low tier 30 fps at the default view and fully zoomed out at
  390×844 and 1280×720.
- Painting the landscape takes a few tens of ms once (about 9k crowns, the rest gradients); it happens on the first
  zoom out, not at boot.

## Checks

- `tests/e2e/e2e.mjs` (town section): − to the farthest view (landscape and pins up), + to the closest, at the three
  viewports; the page still fits.
- `window.__townView()` (limits, zoom, scale) and `window.__townZoom(k)` for checks and the console.
