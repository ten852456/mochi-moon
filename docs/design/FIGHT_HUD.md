# Fight HUD, moments and the result card

Added 2026-12-01 (`feat/ui-fight-status`). The spec is the owner-approved design board (boards Main, Before-fight,
Fight, Fight-desk, Result, Moments). Display only: nothing here changes a fight.

## Where things live

| Part | File |
|---|---|
| HTML HUD: HP band (on the arena's top edge) with portraits, status chips + explain card, skill queues, "what happened" feed, ult cut-in | `src/web/features/fight/hud.ts`, `hud.css` |
| Status rules for the chips and cards (name, colour, what it does, what answers it) | `src/web/features/fight/statusInfo.ts` |
| Screen markup (arena slot with the band on it, run strip, queues, feed, controls) | `renderFighting()` in `src/web/app/ui.ts` |
| Moments in the arena (cut-in hold, KO hit-stop + zoom, banner art slam) | `src/web/features/fight/combatScene.ts` |
| How big the arena is drawn: the shot for a slot of any size | `src/web/features/fight/stageView.ts` |
| The canvas takes the slot's shape (`--stage-fit: fill`) | `src/web/app/layout.ts`, `src/web/play/main.ts` |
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

## The stage (2026-12-02)

Owner: "make the fight stage bigger and move the HP bars down; the gameplay area should grow into the space that is
free today." This replaced the small HP bars over the heads (PR #51, `overheadHp.ts`, removed).

- The arena slot takes everything the queues, feed and controls leave, and the canvas takes the slot's exact shape
  (`--stage-fit: fill`): no letterbox, nothing drawn and then cropped away. `fightView(w, h, hud)` picks the shot: as
  close as it can be while it holds both fighters, the room for numbers over their heads and the HUD above them, and
  never past the painted 640x300 arena. On a narrow (upright) screen the fighters stand closer together (150 units
  apart instead of 230), so they can be drawn big.
- The HP band lies on the arena's top edge over a soft dark fade: portrait, name, HP bar with the numbers on it, one
  row of chips with "+N", the clock in the middle. Under 25% HP a bar's frame pulses red (both sides; the heart is
  ours alone). Only the chips take taps.
- Canvas pixels: one per device pixel, DPR cap 2, inside the tier's budget (`fightPx` in `perf.ts`: 3.0 M high, 1.0 M
  medium, 0.432 M low, the old low-tier canvas). Every other screen goes back to 640x300 at `ZOOM`. `artRes()` picks the
  texture size of the arena and the fighters (2 / 3 / 4 texture px per unit: low / normal / full-HD high tier).
- `CombatScene.setView()` follows the slot (a turned phone mid-fight too): camera, fighters' places, the red edge, the
  text resolution, the KO shot. Damage numbers, status words and labels stay inside the shot and under the HUD; they
  are drawn at 75% of their old world size, so on screen they stay about as big while the fighters grow.

Arena's share of the screen, before → after: 390x844 35.5% → 45.6%; 844x390 20.6% → 58.8%; 1280x720 35.4% → 81.0%;
1440x900 57.7% → 84.6%; 1920x1080 64.8% → 87.2%.

KO: the close-up is only as close as both fighters fit (1.3x at most), and a fallen fighter slides in far enough for
its body to stay in the shot.

## Layouts

- Desktop / tablet: the arena, then one low strip of a fixed height: my queue | feed | run strip + controls | their
  queue.
- Upright phone: run strip, the arena (48% of the height), queues, feed, controls at the bottom (thumb zone). The site
  header is hidden during a fight.
- Phone on its side: the arena takes the full height between my queue + feed and their queue + run strip + controls.

## Moments

- Near death (< 25% HP): the canvas red edge pulses and a heart beats by our portrait.
- Ultimate: 0.6 s cut-in band (portrait + name) over the arena; the replay waits for it. 0.36 s at 2x, none at 4x
  (the old gold label instead); a tap on the arena hides it.
- KO: a 0.25 s hit-stop at every speed, a small push-in (1.3x), then the victory / defeat banner art (`banner-*.webp`)
  slams in with the word on its ribbon and a thump. A draw or a Tower end label keeps the drawn plate.
- Reduced motion: no zoom, shake or slam; the cut-in only fades.

The Tower has its own scene and its own bars (`drawBars()` in `towerScene.ts`); unchanged.
