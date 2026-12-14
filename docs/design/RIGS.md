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
6. **Bake what never moves into the background.** Trees, plants and rocks that nothing can walk behind are painted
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
| frame cap while the town is on screen (`capScene`) | 30 | 30 | 30 |
| heroes | every owned hero | every owned hero | every owned hero (no blink / happy frames) |
| townsfolk (drops live when the tier drops) | 12 | 8 | 4 |
| moon pups | 3 | 3 | 2 |
| particle pool (smoke, chips, sparks, hearts, pops) | 48 | 32 | 16 |
| moon motes | 12 | 6 | 0 |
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

The town draws 4 heroes, 12 townsfolk, 3 pups, 12 moon motes and 12 lights (~150 display objects) for about
+15–20 ms of throttled JS a second (≈ +5 ms on the unthrottled device) over the old static map, at half the frames.
Most of the main thread is the HTML page around the canvas, the same in both. Scripts: `townperf.mjs` / `prof.mjs`
in the pull request description.

## The Tower bosses (`src/web/features/tower/`, 2026-12-01, PR #25)

Gate Golem (F10), Lantern Wraith (F15) and Moon Hydra (F20) follow the same rule. Their kit is `rigKit.ts` (it bakes
with `bake()` from `src/web/art/rig.ts`, so the resolution rule is the same as the town's): a `RigBase` with three
layers (floor, body, companion), the pose it follows from the scene's anchor image, a squash spring, a hop, a face
timer with blinking, the hit tint, and a particle `Pool`. `bossRig.ts` makes the right rig for a monster (`makeRig`,
`RIG_H`) and holds each ultimate's cut-scene look (`CUT`). Preview: `npm run dev:client`, then `/rigs/?boss=golem`
(every move on a button) and `/rigs/climb.html?f=10` (one boss floor in the real climb scene; `&norig=1` shows the
emoji blob). Neither page is part of the build.

### The look (JJ's template: Big Mama Slime, `slimeBoss.ts`)

- One rig per character. Round, chunky shapes, a thick dark outline, a few flat tones per material (dark rim, base,
  light core, a white shine).
- A face per mood: idle, blink, angry, hurt, roar, happy, dizzy, dead (plus any the character needs: the golem's
  sleep).
- Springs for squash and stretch and for lag (fists, heads, a lantern on a pendulum); a hop with gravity.
- Idle life: breathing, blinking, looking at the front hero, bobbing.
- Reactions: a hit squashes it and throws bits off it; a break makes it dizzy; a wind-up glows and trembles.
- A small companion with its own personality (the slime's baby, the golem's bluebird, the wraith's soul wisps, the
  hydra's hatchling in a moon egg) that cheers, flinches and cries.

### The rule, for the bosses

The town's rule above, as the bosses apply it. Why it matters: JJ's slime redraws every path with Phaser Graphics
every frame, and in WebGL Phaser re-triangulates every filled path of a Graphics object each frame (earcut), so it
costs CPU every frame even when the shape does not change. Fine for one character, not for a room full of them.

1. **Bake once.** Every part (body, limbs, the head, each face mood, props, wing and flame frames, particles) is
   painted once with Canvas 2D into a texture at `BAKE_RES` (`bake()` from `art/rig.ts`; the key includes the size, so a cut-in
   portrait at another size bakes its own set once). A rig of the size used in the room bakes in about 10-20 ms, once.
2. **Animate with transforms only.** Images in Containers: position, scale (squash and stretch is the body
   container's scale), rotation, alpha, tint (the scene's hit and stagger tint is passed to the parts when it
   changes), and texture swaps for faces and animation frames. No Graphics are redrawn per frame in the three new
   rigs.
3. **Nothing new per frame.** Particles (chips, dust, globs, sparks, puddles, rock piles) come from a fixed `Pool` of
   Images, made once up to a cap (64 per rig, 8 for a portrait) and reused; the oldest is recycled when full. Floor
   marks (cracks, spikes) are made once at the start and shown or hidden. Per-frame code uses scratch fields, not new
   objects.
4. **Do no work when hidden.** The rig only exists while its floor is shown; a sleeping scene (`stage.show`) does not
   update; Phaser stops the loop when the tab is hidden; a hidden rig skips drawing. The canvas is W × H × ZOOM
   (ZOOM ≤ 2, from the graphics tier), whatever the device pixel ratio.

Budget for a rig: about 50-130 Images (the hydra with 5 heads is the largest), up to 64 pooled particles, under
0.4 ms of script per frame on a desktop.

### Making a new rig

1. Extend `RigBase` (rigKit.ts). It gives the layers (`under` for the floor, `body` for the character, `pets` for a
   companion, a pooled particle layer above everything), the pose it follows, the squash spring, the hop, a mood timer
   with blinking, and the tint.
2. In the constructor, `bake()` the parts (once per size; check one key and return early), make the Images and add
   them to `this.body` back to front; push the ones that take the hit tint to `this.tinted`.
3. Write the moves as state changes (`mood()`, spring kicks, a scripted `act` with a start time), not tweens of
   drawing.
4. `step(s)` runs the physics in small steps; `render()` only sets transforms and textures.
5. Add it to `makeRig()` and `RIG_H` in `bossRig.ts`, and its ultimates to `CUT` (band colours, length, when it
   lands).

`slimeBoss.ts` (JJ's) still redraws with Graphics every frame; it sits behind the same interface (`SlimeRig` in
bossRig.ts). It could be baked the same way later (its body outline wobbles per frame, so it would need a few baked
wobble frames, or a mesh).

### Measured (2026-12-01)

Headless Chrome, 390 × 844 phone viewport, CPU throttled 4× with CDP (`Emulation.setCPUThrottlingRate`, the same
throttle as DevTools Performance), 12 s windows after warm-up. "ms/frame" = main-thread task time per rendered frame
(`Performance.getMetrics` TaskDuration). Headless Chrome is not held to 60 Hz, so fps is "frames it managed"; compare
ms/frame. One machine, one or two runs each: differences under ~10% are noise.

**A rig alone** (`/rigs/?boss=…&auto=1`: a scripted loop of moves, hits, a wind-up, a break, the ultimates, beaten):

| Rig | Main thread ms/frame | Busy | Rig update ms/frame |
|---|---|---|---|
| Big Mama Slime (Graphics every frame) | 7.8 | 99% | 0.71 |
| Gate Golem (baked) | 2.2 | 39% | 0.37 |
| Lantern Wraith (baked) | 2.3 | 41% | 0.32 |
| Moon Hydra (baked) | 2.3 | 41% | 0.32 |

**A boss floor in the real climb scene** (`/rigs/climb.html?f=…`, the fight playing):

| Floor | Emoji blob (before) | Rig | Rig + stars baked (PR #25) |
|---|---|---|---|
| F5 Big Mama Slime | 46.4 ms (21.5 fps) | 59.0 ms (16.9 fps) | 17.7 ms (55.9 fps) |
| F10 Gate Golem | 50.0 / 67.9 ms | 53.6 / 68.6 ms | 24.2 ms (41 fps) |
| F15 Lantern Wraith | 74.7 ms (13.3 fps) | 76.2 ms (13.1 fps) | 24.1 ms (41 fps) |
| F20 Moon Hydra | 118.3 / 124.6 ms | 104.2 / 115.0 ms | 52.2 ms (19.1 fps) |

The baked rigs cost about the same as the emoji blob; JJ's slime adds about 12 ms under 4× throttle. The scene
itself was the big cost. A CPU profile showed most of it in Phaser's Graphics triangulation: the sky's 320 stars
were one static Graphics, re-triangulated every frame even inside a room. They are now Images of one baked dot.

**Still drawn with Graphics every frame in the climb scene** (the next step for phones): the scene's HUD in
`drawBars()`: the team panel (about 800 commands a frame), the monster's bars and pie icons (about 440), the floor
rings and target marks (about 200); plus the short-lived effects in `features/fight/fx.ts` and a few `ultSig`
effects. Baking the panel's static frame and drawing only the changing fills would take most of what is left. The
climb scene caps itself at 60 fps on faster screens, as a fight does (`capScene`, 2026-12-11; the town's is 30).

## The Tower's common monsters (`mobArt.ts`, `mobRig.ts`, 2026-12-02)

The 7 normal monsters follow the same rule with one small base, `MobRig` (on `RigBase`): idle, attack (wind back, strike,
optional leap), hurt, dizzy, dodge blur, beaten. About 15-25 Images each, a pool of 24 particles.

- `mobArt.ts` is Canvas 2D paint only: the parts, a face per mood and a rest `layout` (back to front). The rig bakes it,
  and `mobPortrait(id)` paints the same layout once into a small PNG data URL for HTML (floor list, climb log). A new
  monster is a painter in `mobArt.ts`, a class in `mobRig.ts` and 4 looks in `mobLooks.ts` (a palette each:
  `TOWER_MONSTERS.md`, Looks).
- Signatures: Puff Slime's cotton puff and bounces; Moon Bat's wings, and a blur when it dodges (`dodge()`, from the
  evade event); Spore Cap's spores; Ember Imp's head flame, fireball and the leap to the back hero; Bone Knight's
  shield, up while it holds a shield (`onShield`); Frost Wisp's mist, shards and hail; Thorn Beast's spikes, up for as
  long as it reflects (`thorns(ms)`, at the playback speed).
- Low tier and reduced motion: no particles (read live). Reduced motion also stops bobbing, leaps and the dodge.
- Preview: `/rigs/?boss=bat` (`&look=0..3` for its looks) and `/rigs/climb.html?f=1` as for the bosses.

Measured (headless Chrome, 390 × 844 at DPR 3, CPU 4× throttled, rAF held to about 60 Hz, F14 Thorn Beast, 8 s windows
by the V8 profiler, unminified dev build, two runs each): the rig's code is 0.20-0.22 ms a frame (low tier 0.18). The
whole scene was 43-46 fps with the rig and 43-45 with the emoji blob: no difference above the noise.

## What it looks like

Night (21:00, the clock tint and the lights) · day · a collect pop · a hero in a run at the arena gate (⚔ over its job)
· phone landscape in Thai: `docs/design/img/town-iso-*.webp`.

![town at night](img/town-iso-night.webp)
