# Character rigs: bake once, animate with transforms

How the Tower bosses are drawn (2026-12-01, branch on top of `feat/v51-tower-monsters`), so cosmetics (JJ) and other
agents can make more characters the same way. Code: `src/web/features/tower/rigKit.ts` (the kit),
`golemBoss.ts`, `wraithBoss.ts`, `hydraBoss.ts` (three rigs), `bossRig.ts` (the factory, heights, cut-scene looks).
Preview: `npm run dev:client`, then `/rigs/?boss=golem` (every move on a button) and `/rigs/climb.html?f=10` (one boss
floor in the real climb scene). Neither page is part of the build.

## The look (JJ's template: Big Mama Slime, `slimeBoss.ts`)

- One rig per character. Round, chunky shapes, a thick dark outline, a few flat tones per material (dark rim, base,
  light core, a white shine).
- A face per mood: idle, blink, angry, hurt, roar, happy, dizzy, dead (plus any the character needs: the golem's
  sleep).
- Springs for squash and stretch and for lag (fists, heads, a lantern on a pendulum); a hop with gravity.
- Idle life: breathing, blinking, looking at the front hero, bobbing.
- Reactions: a hit squashes it and throws bits off it; a break makes it dizzy; a wind-up glows and trembles.
- A small companion with its own personality (the slime's baby, the golem's bluebird, the wraith's soul wisps, the
  hydra's hatchling in a moon egg) that cheers, flinches and cries.

## The cost rule

JJ's slime redraws every path with Phaser Graphics every frame. In WebGL Phaser re-triangulates every filled path of a
Graphics object each frame (earcut), so it costs CPU every frame even when the shape does not change. That is fine
for one character, not for a scene full of them on a phone. So:

1. **Bake once.** Every part (body, limbs, the head, each face mood, props, wing and flame frames, particles) is
   painted once with Canvas 2D into a texture at ZOOM resolution (`bake()`; the key includes the size, so a cut-in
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

## Making a new rig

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

## Measured (2026-12-01)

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

| Floor | Emoji blob (before) | Rig | Rig + stars baked (this branch) |
|---|---|---|---|
| F5 Big Mama Slime | 46.4 ms (21.5 fps) | 59.0 ms (16.9 fps) | 17.7 ms (55.9 fps) |
| F10 Gate Golem | 50.0 / 67.9 ms | 53.6 / 68.6 ms | 24.2 ms (41 fps) |
| F15 Lantern Wraith | 74.7 ms (13.3 fps) | 76.2 ms (13.1 fps) | 24.1 ms (41 fps) |
| F20 Moon Hydra | 118.3 / 124.6 ms | 104.2 / 115.0 ms | 52.2 ms (19.1 fps) |

The baked rigs cost about the same as the emoji blob; JJ's slime adds about 12 ms under 4× throttle. The scene
itself was the big cost. A CPU profile showed most of it in Phaser's Graphics triangulation: the sky's 320 stars
were one static Graphics, re-triangulated every frame even inside a room. They are now Images of one baked dot.

**Still drawn with Graphics every frame** (the next step for phones, not in this branch): the scene's HUD in
`drawBars()`: the team panel (about 800 commands a frame), the monster's bars and pie icons (about 440), the floor
rings and target marks (about 200); plus the short-lived effects in `features/fight/fx.ts` and a few `ultSig`
effects. Baking the panel's static frame and drawing only the changing fills would take most of what is left.
Town idle frame cap (30 fps when nothing moves) is also not in this branch.
