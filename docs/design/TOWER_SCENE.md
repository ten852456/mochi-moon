# Tower climb scene (template)

Code: `src/web/features/tower/towerScene.ts` (Phaser scene `tower`), opened from the UI view `towerClimb` in
`src/web/app/ui.ts`. Not live: branch `feat/v51-tower-monsters` (Tower v2, `docs/design/TOWER_MONSTERS.md`).

## What it plays

1. **Overview.** The tower from outside, ground to roof. Windows light up floor by floor up to the floor the climb
   reached; the floor that stopped the climb lights red. Floors above stay dark but show their number, monster and
   modifiers. A "Reached F12!" marker sits next to the highest cleared floor.
2. **The climb, floor by floor.** The camera dives into F1; the outer wall and the roof fade away. Each floor's fight
   plays; after a clear the heroes still standing walk back out through the door and the camera climbs to the next
   floor, up to the floor that stopped the climb (or F20). The result card waits for an ultimate's cut-in to finish.
   Then the camera pulls back out to the tower.
3. **Tower view (interactive).** Drag or scroll up and down to see every floor; a lit floor glows under the pointer.
   A floor where heroes fell has a red outline and "🪦 name" on the wall. Tap a lit floor to zoom in and watch its
   fight, then the camera returns to the tower view.

Controls: speed (1× / 2× / 4×), skip (the intro or the fight), tower view, back to the Tower panel (the text log,
rewards, what-if). It opens right after a climb or the taster, and from **🎬 Watch the climb** on the Tower panel.

## A fight: the team against a big monster

The floor's fight is re-run in the browser with `replayFloor()` (`towerFight` with events) from the climb log, so the
scene shows the server's climb exactly.

**Stage.** The 3 heroes stand close together on the left in their order: front (nearest the monster), middle (a step
further into the room, a little smaller) and back (nearer the camera); depth follows the feet. The monster fills the
right half and towers over them: normal monsters about 2× a hero, mini bosses 2.3×, grand bosses 2.8×. When a hero
falls the others step into the open places.

**Team panel.** Under the room, one card per hero: portrait, name, place (Front / Mid / Back or 🪦), HP and shield
numbers, and the ultimate as a round icon that fills like a pie (it glows when ready, greys once used). The card of a
hero the monster is about to hit glows red. Over the heads only a thin HP line stays.

**Monster UI** (over its head): HP bar (white ticks at its HP-ultimate shares, grey once fired), stagger bar (gold,
white flash on a weak hit, violet counting down while staggered), its ultimates as pie icons on the left (timed: fills
with the cooldown, red and pulsing during the wind-up; HP: fills as HP falls toward the next share) and its **intent**
on the right. Under the bars: its weak lines (gold rim) and resisted lines (dim, crossed).

**Intent.** Up to 3 s before a move lands, its badge shows next to the monster's bars (⚔ hit, 💥 all, 🔥 burn, ☠ poison,
❄ freeze, 🛡 shield, 💚 heal, 🐍 new head; gold for an ultimate), and each hero it will hit gets a red ring on the
floor and a ▼ over the head.

**Skill notes (rhythm style).** Every hero skill and every monster move falls like a note onto a ring over its user's
head and bangs with its name when it lands. Monster moves use a red badge with the move's effect icon.

**Effects.** Hit and dodge skills dash to the monster and back; other skills throw a bolt in the line's colour; the
skill's particle effects play from `features/fight/fx.ts`. Monster moves lunge and hit their targets with slashes,
flames, frost or a wave across the floor (moves on everyone). A shared heal or shield (the 50% share) draws a beam from
the giver to each ally. Hits on a staggered monster show gold numbers; WEAK! / RESIST pop beside the monster.

**Big moments.**

- *Boss intro:* on F5/10/15/20 the room dims and a card slams in with the boss's name, title, weak and resisted lines.
- *Hero ultimate:* the fight holds; the room dims and a band in the hero's own colours and tilt (`ULT_LOOK`), with the
  hero (cast pose), a glyph, its name and the ultimate's name, sweeps across. Then each hero's signature plays in the
  room (`ultSig`): assassin a dark room, crescent moon and crossed cuts · duelist green afterimages and a flurry ·
  knight a shield dome over the team, then a shield slab slams the monster · berserker red rage rings and the hero
  swells · pyro a fire pillar on the monster · thornguard poison spikes out of the floor · witch the room frosts, ice
  shards rain, the monster freezes · chrono a gale sweeps the room · luckycat a coin rain · sage a clock face whose
  hand turns once.
- *Break:* about half a second of slow motion, the stagger bar shatters into shards, the monster reels with 💫.
- *Wind-up:* a red ring closes around the monster, with "Break it!"; an interrupt cracks the ring apart.
- *Monster ultimate:* a red flash over the room, a hard shake and a short camera push-in.

### Big Mama Slime (F5): the first boss with its own art

`src/web/features/tower/slimeBoss.ts` draws her by hand every frame instead of the emoji blob; the scene keeps an
invisible anchor image (position, angle, alpha, tint) and the rig follows it (`RIG_H` in `towerScene.ts` lists the
rigged monsters and their height, 172).

- *Body:* a jelly blob with springs for squash and stretch, a wobbling outline, ripples after a hit, drips on her
  sides, shine, bubbles rising inside and a swallowed coin and bone drifting in her. A gold crown on a lagging spring
  (it twinkles). A baby slime hops at her side and reacts (cheers her moves, flinches at big hits, cries when she falls).
- *Face:* idle (blinks, looks at the front hero), angry (brows, red glints, fangs), hurt (> <), roar (open mouth,
  tongue), dizzy (spiral eyes, tongue out), happy, dead (X X).
- *Moves:* she drops from the ceiling when the team walks in; Bounce = an angry hop at the front hero; Splat = she
  spits goo globs in arcs at every target; goo drops splash into puddles that fade.
- *Wind-up:* she puffs up, glows red and trembles. *Break / interrupt:* the air whooshes out of her top, dizzy.
- *Body Slam (her ultimate) is a cut-scene; the fight holds for it:* a slime-green band slams in with her roaring
  portrait, her name and "Body Slam!"; she crouches, leaps out of the top of the room, her shadow swells over the team
  ("!" over each hero), she crashes down on them (white flash, shockwave rings, goo everywhere, heroes squashed flat, a
  hard shake), then hops back home.
- *Beaten:* she melts into a puddle, her crown pops off and rolls, the baby cries.
- *Result card:* cleared or not, the fight's time, breaks and the MVP (most damage to the monster).

**Entering a floor.** The team still standing walks in through the doorway on the left and takes its places; the
monster roars (bosses with the intro card).

**Fallen heroes.** A hero who falls tips over, vanishes in a puff (a little 👻 floats up) and a gravestone drops into
the graveyard corner by the fence. The stone stays in the room where the hero fell; the hero is not on later floors. A
Spare Heart crumbles the grave and the hero stands up again.

## Art: painted mock now, slots for real art

Everything is painted in code today (`src/web/features/tower/towerArt.ts` and `towerScene.ts`, Canvas 2D at ZOOM×
resolution). Heroes reuse the chibi art (`src/web/art/chibi.ts`), skill notes the skill icons, weak lines the line
icons. Each texture key can be replaced by an image of the same size.

| Texture key | Today | Size (world units) |
|---|---|---|
| `tw_room` | stone wall, moonlit window and light shaft, doorway, banners, lanterns, vines, cobweb, graveyard fence, planks, rug | 560 × 250 |
| `tw_room_boss` | the same in dark red, red carpet with gold trim (F5, F10, F15, F20) | 560 × 250 |
| `tw_shell0`–`2` | outer wall of one floor: lavender bricks, pink scalloped ledge, vines on 2 of 3 | 596 × 250 |
| `tw_win_off` / `_on` / `_lost` | arched window: dark, warm lit with glow, red with glow | 110 × 150 |
| `tw_roof` | scalloped cone, dormer with bunny face, balcony rim, flags, moon on a spire | 720 × 440 |
| `tw_ground` | grass with flowers, stone path, lantern posts | 3000 × 260 |
| `tw_door` | the front door with the bunny emblem | 130 × 150 |
| `tw_grave` | gravestone with RIP, grass and a flower | 40 × 50 |
| `mon_<id>` | a monster: its emoji on a glowing blob in its colour (`MonsterDef.look`); Big Mama Slime is drawn by `slimeBoss.ts` instead | 160 × 160 |
| `mvb_m_<glyph>` / `mvb_u_<glyph>` | a monster move badge (red) / ultimate badge (gold) | 40 × 40 |

## Next steps (not built)

- Real monster art (idle, attack, staggered, down) in the `mon_<id>` slots; boss-only room dressing.
- Sound: Tower and boss music, floor-clear and rest sounds.
- Modifier icons (text today) and Seal effect art (text pop-ups today).
