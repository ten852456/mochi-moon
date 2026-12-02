# Fight HUD, moments and the result card

Added 2026-12-01 (`feat/ui-fight-status`). The spec is the owner-approved design board (boards Main, Before-fight,
Fight, Fight-desk, Result, Moments). Display only: nothing here changes a fight.

## Where things live

| Part | File |
|---|---|
| HTML HUD: HP band with portraits, status chips + explain card, skill queues, "what happened" feed, ult cut-in | `src/web/features/fight/hud.ts`, `hud.css` |
| Status rules for the chips and cards (name, colour, what it does, what answers it) | `src/web/features/fight/statusInfo.ts` |
| Screen markup (run strip, band, arena slot, queues, feed, controls) | `renderFighting()` in `src/web/app/ui.ts` |
| Moments in the arena (cut-in hold, KO hit-stop + zoom, banner art slam) | `src/web/features/fight/combatScene.ts` |
| HP bars over the fighters' heads (arena) | `src/web/features/fight/overheadHp.ts` |
| Red edge under 25% HP | `src/web/features/fight/danger.ts` (canvas) + `.fh-beat` heart in the HUD |
| Result card ("why you lost / won", fixes, MVP, hearts) | `resultCardHTML()` in `src/web/features/fight/explainView.ts`, styles in `explain.css` |

## How the HUD is fed

`CombatScene.play()` calls `hud.begin()`, every event goes to `hud.event()` (also while skipping, with
`hud.setQuiet(true)`), and `update()` calls `hud.frame()` with the scene's HP, shields, `Fx` snapshots, cooldown
ratios (from the replay trace) and frozen flags. `render()` may rebuild the fight screen at any time (speed button,
language), so the HUD finds its elements by id on every paint and repaints them when they are new.

Cost: HP bars repaint only after an event; chips, queue rings and the clock about 15 times a second; chips are
rebuilt only when the set of statuses changes (values and rings are updated in place). Everything that moves uses
transforms, opacity or a CSS variable. The canvas no longer draws HP bars, names, chips, the clock or the floor
skill strip during a fight.

## Statuses

Twelve chips: poison, burn, freeze, slow, wound, delay (the wind line's "cooldowns pushed back"), power, charge,
thorns, iron will, dodge, haste. Most come from the event snapshot (`Fx`). Wound and delay are not in the snapshot:
the HUD tracks them from their status events (wound's time is read from the skill or ultimate that applied it; a
non-dot cleanse clears it). Every rule in the explain cards is read from `src/sim/combat.ts` / `tuning.ts`
constants, so the cards stay true when numbers are tuned.

Tap a chip (touch) or hover it (mouse; a click pins it) for its card. Enter / Space open it from the keyboard.

One row of chips per side, always inside the band (2026-12-02): a second row used to spill onto the arena, which is
placed once and does not follow a taller band. Chips that do not fit fold into a "+N" chip (measured only when the
set of statuses changes, `fitChips`); tapping it opens the full list over the arena until the next tap elsewhere.

PC / tablet arena: the slot may zoom up to 25% past letterboxing (`--stage-zoom: 1.25`, `layout.ts placeStage`),
cropping a little sky and floor instead of leaving empty sides; the feed keeps one height (124px) so the arena does
not shrink as lines arrive.

## Layouts

- Desktop / tablet: run strip and HP band on top, the arena, then my queue | feed + controls | their queue.
- Upright phone: run strip, HP band, a taller arena (`--stage-fit: cover` crops its sides; `layout.ts` reads it),
  queues, feed, controls at the bottom (thumb zone). The site header is hidden during a fight.
- Phone on its side: HP band on top, then my queue + feed | arena | their queue + run strip + controls.

## Moments

- Near death (< 25% HP): the canvas red edge pulses and a heart beats by our portrait.
- Ultimate: 0.6 s cut-in band (portrait + name) over the arena; the replay waits for it. 0.36 s at 2x, none at 4x
  (the old gold label instead); a tap on the arena hides it.
- KO: a 0.25 s hit-stop at every speed, a small push-in (1.3x), then the victory / defeat banner art (`banner-*.webp`)
  slams in with the word on its ribbon and a thump. A draw or a Tower end label keeps the drawn plate.
- Reduced motion: no zoom, shake or slam; the cut-in only fades.

## HP bars over the heads

Added 2026-12-02 (owner: the HUD band is too far from the fighters to watch HP and the action at once). The HUD band
stays as it is; a small bar also sits over each fighter's head in the arena (`overheadHp.ts`).

- Fed in the same `update()` call and with the same values as `hud.frame()` (HP, max HP, shields after the held
  events), so it moves with the HUD bar and the damage numbers; Skip snaps it to the end state.
- Looks like the HUD bar: green HP, amber at 35% or less, a red trail of recent damage that waits 0.15 s and then
  catches up, the shield on the bar right after the HP (a strip on top when HP is full). The enemy's bar is mirrored
  like the HUD's. Frame in the side colour (sky us, pink them). Under 25% HP its frame pulses red, the near-death cue.
- Follows the fighter's x (lunge, knockback, shiver); the y is fixed over the head (the breathing squash does not
  bob it). Depth 6: over the fighters and their status looks, under the damage numbers and status words (23), which
  rise across it and stay readable. Fades out at a KO; hidden outside a fight (shop, hero select).
- Cheap: seven rectangles per fighter made once; a frame changes only x and the scaleX of a bar still easing.
  Reduced motion: no easing, no trail, a steady red frame instead of the pulse.
- The Tower has its own scene and its own bars (a thin line over each hero, the monster's bar placed by its rig
  height, `drawBars()` in `towerScene.ts`); unchanged.
