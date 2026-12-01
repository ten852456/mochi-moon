# Character rigs that stay cheap (bake once, move by transforms)

Written 2026-12-01 with the isometric town (`src/web/features/town/`). For JJ (cosmetics, monsters) and every agent
who adds something alive to a scene. The look is JJ's Tower v2 style (`slimeBoss.ts`: round jelly bodies, thick
dark outline, springy squash and stretch, a face per mood, a small companion with personality). This page is about
drawing that look without burning the player's battery.

## The rule

1. **Paint each part once.** At load, paint every part into a texture with the Canvas 2D API at the canvas
   resolution (`bake()` in `src/web/art/rig.ts`: `BAKE_RES` = the canvas pixels per world unit, never above 2).
   A part is a body, ears, a face per mood, a prop, a hand, a bubble. Not a pose of the whole character.
2. **Animate with transforms only.** Each frame sets numbers on images: `scale` (squash and stretch), `rotation`
   (lean, ear and prop lag), `x / y` (hop, face lag, look direction), `alpha`, and `setTexture` to swap a face or
   a pose (only when it changes). Springs (`Spring` in rig.ts) drive the squash, the lag and the overshoot.
3. **No new objects per frame.** Particles come from one fixed `ParticlePool` (spawn takes the oldest when all are
   busy); rigs keep plain number fields; paths are planned when a walk starts, not per frame. No `tweens.add` per
   frame either (a tween is an object).
4. **Graphics redraw per frame only where nothing else works**, and say where in the pull request. The town has
   none: the selection outline and the ready bubbles redraw on a change (a tap, a farm refresh), not per frame.
5. **Depth by the feet, only when it changes.** Phaser re-sorts the whole display list on every `setDepth` call,
   even with the same value. Use `sortByFeet()` (townLife.ts): round the foot y and set it only when it differs.
6. **Bake what never moves into the background.** Trees, bushes and rocks that nothing can walk behind are painted
   into the ground texture (`DECO[].baked`, townIso.ts); only the ones near roads and plots stay sorted sprites.
7. **Copy big art down to the size it is shown.** chibi.ts paints a hero pose at about 300×350 px; the town shows
   heroes 30 units tall, so each pose is copied once into a small texture (`shrinkPose`, townLife.ts). Smaller
   GPU memory, no aliasing, and chibi.ts stays untouched.

## A rig, step by step (the town's mochi folk, `JellyRig`)

```
container (x, y = the feet; depth = round(y))
├─ shadow      baked ellipse, scale shrinks while hopping
├─ ears        optional, rotation = ear-lag spring
├─ body        baked jelly (dark rim, base, light core, shine, plum outline); scaleX = 1 + sq, scaleY = 1 − 0.85·sq
├─ face        one baked texture per mood (idle, blink, happy, surprised, sleepy); y follows the squash plus a lag
│              spring, x slides toward what it looks at
├─ hand        shown while waving, rotation swings
├─ prop        basket / parcel / wood / lantern / leaf / flower / bow: rides the head with its own lag spring
└─ emote       chat bubble (dots or a note), shown in turns while two folk chat
```

Per frame it steps three springs and sets about ten numbers. Moods are a texture swap. A tap is a squash kick, a
surprised face, a hop and a heart. The hero rig (`HeroRig`) is the same idea with the chibi poses as frames (idle,
cast on the work beat, hit when poked, blink, happy).

## Budgets (the town, per graphics tier)

| | high | medium | low |
|---|---|---|---|
| frame cap while the town is on screen (`setSceneCap`) | 30 | 30 | 30 |
| heroes | every owned hero | every owned hero | every owned hero (no blink / happy frames) |
| townsfolk (drops live when the tier drops) | 12 | 8 | 4 |
| moon pups | 3 | 3 | 2 |
| particle pool (smoke, chips, sparks, hearts, pops) | 48 | 32 | 16 |
| fireflies | 12 | 6 | 0 |
| work chips | yes | yes | no |

prefers-reduced-motion: nobody moves, no particles, the tint and the lights stay.

A sleeping scene (a fight on screen) is not stepped, and Phaser stops the loop while the tab is hidden. The
canvas is the world (640×300) × ZOOM (2, or 1.5 on low), so the render resolution is never above 2× whatever
the device pixel ratio is.

## Measured (2026-12-01, pull request "Isometric living town")

Headless Chromium with the DevTools CPU throttle at 4×, requestAnimationFrame pinned to 60 Hz (headless has no
vsync), the town at 21:00 with every hero working or idle, sampled by the V8 profiler over about 9 s. Two runs each:

| | phone 844×390 (touch, DPR 3) | desktop 1280×720 |
|---|---|---|
| `main` (top-down town): game fps | 52 · 53 | 52 · 52 |
| `main`: town JS ms per second / per frame | 61 · 56 / 1.2 · 1.1 | 50 · 54 / 1.0 · 1.0 |
| iso town: game fps (cap 30) | 26 · 25 | 26 · 26 |
| iso town: town JS ms per second / per frame | 69 · 77 / 2.7 · 3.0 | 69 · 75 / 2.7 · 3.0 |
| GC ms per second, main → iso | 6.3 · 6.0 → 5.9 · 6.5 | 7.7 · 7.2 → 6.2 · 6.2 |
| browser-native ms per second (page CSS, compositing), main → iso | 690 · 644 → 631 · 722 | 720 · 826 → 744 · 798 |

The town draws 4 heroes, 12 townsfolk, 3 pups, 12 fireflies and 12 lights (~150 display objects) for about
+15–20 ms of throttled JS a second (≈ +5 ms on the unthrottled device) over the old static map, at half the frames.
Most of the main thread is the HTML page around the canvas, the same in both. Scripts: `townperf.mjs` / `prof.mjs`
in the pull request description.

## Big Mama Slime (`src/web/features/tower/slimeBoss.ts`)

It redraws its whole body every frame with Phaser Graphics (a 56-point outline filled three times, inside loot,
drops, puddles and the baby slime), which is fine for one boss on screen but would not scale to a room of monsters.
If more monsters get rigs like it, bake it the same way: body rim / base / core as textures squashed by scale, two
or three baked wobble frames instead of the per-frame outline, the face moods as frames, drops and puddles from a
pool of images. Not changed here (JJ owns it).

## What it looks like

Night (21:00, the clock tint and the lights) · day · a collect pop · a hero in a run at the arena gate (⚔ over its job)
· phone landscape in Thai: `docs/design/img/town-iso-*.webp`.

![town at night](img/town-iso-night.webp)
