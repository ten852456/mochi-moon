# Tower climb scene (template)

Code: `src/web/features/tower/towerScene.ts` (Phaser scene `tower`), opened from the UI view `towerClimb` in
`src/web/app/ui.ts`. Not live: branch `feat/v51-tower-scene`.

## What it plays

1. **Overview.** The tower from outside, ground to roof. Windows light up floor by floor up to the floor the climb
   reached; the floor that stopped the climb lights red. Floors above stay dark but show their number, boss and
   modifiers. A "Reached F12!" marker sits next to the highest cleared floor.
2. **Last floor.** The camera dives into the last floor of the climb (the one that stopped it, or F20) and the outer
   wall fades away. Only that floor's fight plays on its own. Then the camera pulls back out to the tower.
3. **Tower view (interactive).** Drag or scroll up and down to see every floor; a lit floor glows under the pointer.
   Tap a lit floor to zoom in and watch its fight, then the camera returns to the tower view.

**A fight.** All 3 heroes stand in the room in a line (the active one in front, a downed one lies at the back), the
floor's ghost on the right. Each part of the climb log is re-run in the browser with `simulate()` from its start
state, the same way the ▶ replay does, so the scene shows the server's climb. Tokens (Seals fired, burn carried,
supplies, Hydra heals) pop up when a hero tags in.

**Skill notes (rhythm style).** Every skill use falls like a rhythm-game note from the top of the room onto a ring
above its caster's head, timed to land on the cast. On landing it bangs: a ring burst in the skill's line colour, a
white flash, the icon pops and fades, the skill name jumps out, the camera shakes a little (more for an ultimate).

**Impact.** Hits flash the target white and knock it back; the damage number grows with the hit; a hit of 12%+ of
max HP pauses the fight for 70 ms and shakes the camera; KO and clear shake harder.

Controls: speed (1× / 2× / 4×), skip (the intro or the fight), tower view, back to the Tower panel (the text log,
rewards, what-if). It opens right after a climb or the taster, and from **🎬 Watch the climb** on the Tower panel.

**Entering a floor.** The team still standing walks in one by one through the doorway on the left (a hop on every
step, a soft footstep), takes its places, and the ghost answers with a roar (shake, "!!").

**Fallen heroes.** A hero who falls tips over, vanishes in a puff (a little 👻 floats up) and a gravestone drops into
the graveyard corner by the fence with a bounce. Heroes who fell on an earlier floor are already graves when the room
opens. A Spare Heart crumbles the grave and the hero stands up again.

## Art: painted mock now, slots for real art

Everything is painted in code today (`src/web/features/tower/towerArt.ts`, Canvas 2D with gradients and glows, at
ZOOM× resolution). Heroes and ghosts reuse the chibi art (`src/web/art/chibi.ts`), skill notes the skill icons. Each
texture key can be replaced by an image of the same size.

| Texture key | Today | Size (world units) |
|---|---|---|
| `tw_room` | stone wall, moonlit window and light shaft, doorway, banners, lanterns, vines, cobweb, graveyard fence, planks, rug | 560 × 250 |
| `tw_room_boss` | the same in dark red, red carpet with gold trim (F10, F20) | 560 × 250 |
| `tw_shell0`–`2` | outer wall of one floor: lavender bricks, pink scalloped ledge, vines on 2 of 3 | 596 × 250 |
| `tw_win_off` / `_on` / `_lost` | arched window: dark, warm lit with glow, red with glow | 110 × 150 |
| `tw_roof` | scalloped cone, dormer with bunny face, balcony rim, flags, moon on a spire | 720 × 440 |
| `tw_ground` | grass with flowers, stone path, lantern posts | 3000 × 260 |
| `tw_door` | the front door with the bunny emblem | 130 × 150 |
| `tw_grave` | gravestone with RIP, grass and a flower | 40 × 50 |

Still to come: Gatekeeper and Hydra art (today the floor's ghost, tinted and ×1.25), modifier icons (text today),
Seal effect art (text pop-ups today).

## Next steps (not built)

- Real art in the slots above; skill effects in rooms (reuse `features/fight/fx.ts`).
- Tap a room after the climb to replay that floor.
- Hand-off animation (the next hero jumps in) and a Seal effect between heroes.
- Sound: Tower music, floor-clear and rest sounds.
