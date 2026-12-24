# Tower equipment (rules 3)

Owner decisions 2026-12-02 and 2026-12-03. It replaces Kit in the Tower. Nothing here enters the Arena or Ranked.
The engine is in `src/sim/towerGear.ts`, `tower.ts` and `towerFight.ts`; **off until every part below is merged**:
the server game still has it behind `TOWER_GEAR=on`. On chain (2026-12-24, not deployed yet): see "On chain" below.

## Pieces

- 3 slots per hero: weapon = attack, armour = HP, charm = utility (stagger bar, or Rations heal more). The Seal slot
  stays. Tiers T1 / T2 / T3. Neutral pieces: worn, a weapon takes the hero's own look and name.
- Looks (`src/web/art/chibi.ts` `Arm`): a worn weapon keeps the class shape and the Dressing Room colours; the tier adds
  an ornament at its tip (T1 tassel, T2 crescent moon, T3 dawn star) and the special a glow in its colour, brighter for a
  rarer step. Tower climbs, the equipment page and the upgrade page only; a broken weapon shows nothing.
- Obtained from Tower drops only: no shop, no craft, the house sells none. Upgrade, reroll, repair, synthesise back
  and taking duplicates apart use town ore and dropped pieces.
- Base (attack / HP): T1 +12%, T2 +24%, T3 +38%. Charm bar +10 / 15 / 20%, Ration +15 / 24 / 33% (the Ration numbers
  are [I]: sized to the bar charm by the fitted weights below, not simulated on their own).
- Specials, random, a better number is rarer (40 / 28 / 18 / 10 / 4%) and min and max rise with the tier. T3 max:
  boss 18%, staggered 30%, normal monster 36% (weapons); under half HP 15.5%, in front 6.8% (armour, hit damage only).
  The sizes are balanced so the five are about equal; AoE and boss-ultimate reductions were cut (almost no effect).

## The account store (`src/shared/gear.ts`)

Only when the server has `TOWER_GEAR=on` (default off). The player ops are in `POST /api/vault`.

- Drops, counted climbs only, server dice: a boss cleared drops a piece 50% of the time. F5 weapon (T1 80 / T2 20%),
  F10 armour (T1 50 / T2 50%), F15 charm (T2 80 / T3 20%), F20 a piece of a slot the player picks (T2 50 / T3 50%).
  Each boss floor counts its own clears on the account and is certain every 10th clear (F5 T1, F10 T2, F15 T2), F20
  every 3rd (T3); the count goes on after a lucky drop. The first F3 clear of an account gives one T1 of a slot the
  player picks. Ore also on F16-19. Rules 3 scores on its own board (`@v3`).
- 10 climbs to a piece, then it breaks (stays worn, gives nothing). Repair to full: 14 / 40 / 60 ore by tier [I].
- The bag holds 30 pieces; worn pieces and parts take no room. A drop into a full bag becomes parts. Taking a piece
  apart gives T1 parts of its slot type: T1 1, T2 3, T3 9.
- Upgrade: the main piece is never lost. A try burns 1 part of the slot type and 10 ore (T1 to T2, 50%, certain on the
  5th) or 20 ore (T2 to T3, 15%, certain on the 20th). The counters are per slot type on the account. 3 T3 upgrades a
  week. The special keeps its step, so its number never goes down; an upgraded piece is bound.
- Reroll a special: 5 / 10 / 20 ore, keep the old one or take the new one, option to keep the type, the best step is
  certain on the 30th reroll of the piece.
- Synthesise back (taking a piece off) is free and changes nothing. Wearing a piece binds it. Only T2+ that was never
  worn or upgraded can be traded on the Moon Market (`MOON_MARKET=on`): between players only, no bot sells or buys a
  piece; one product per slot, tier and special (or charm kind), the step and climbs left travel with the piece. A
  listed piece waits in escrow; a piece waiting for a reroll pick cannot be listed.
- Upgrades and rerolls: the server rolls, one per request with a request id (a retry gets the same answer), on disk
  before the answer is shown (as for a Crack).
- With the switch on, climbs use rules 3 floors and the worn equipment; a counted climb takes 1 from every working piece
  the three heroes wear, practice and the taster take nothing.
- Old Kits are converted when the store opens: Kit T1 / T2 to weapon + armour of the tier, Kit T3 to weapon T3 +
  armour T2, the uses left become climbs left, worn stays worn. The old list is kept in `oldKit`. A Kit that
  does not fit the bag waits as a Kit until there is room. With the switch on, Kit cannot be crafted, bought or sold;
  a seller can still cancel a Kit listing (it comes back and is converted).

## Floors and modifiers (rules 3)

The floor scale × `FLOOR_CURVE` (v3, 2026-12-24: F5 ×0.58, F10 ×0.78, F15 ×1.25, F20 ×2.10; the full list is in `towerGear.ts`). Regenerating 1.5 → 1.0%, Frenzied 30 →
20%, Glass attack ×1.3 → ×1.2. The curve and the modifiers were tuned together, not one by one.

## Boards

Pure: no equipment and no Seals. Fair (the main one): base values up to T2, no specials, Seals on. Full: everything.
A climb with a lantern never counts on a board: the board columns run without it.

## On chain (2026-12-24, `onchain/programs/mochi-game/src/gear.rs`)

Same rules and numbers (generated from `src/shared/gear.ts` by `codegen-tower.mts`). What differs from the server game:

- A public `Gear` account per wallet, made (one approval) with the Tower's fight storage before the first counted climb.
- A piece loses its climb when the climb is locked, so a climb given up on costs one use like any other.
- Upgrades, rerolls and the slot pick use the VRF: the cost is paid with the request, the answer comes in a second
  transaction; one waits at a time.
- At most 16 pieces wait for a slot pick; a further one comes as a piece of a rolled slot.
- Kits: converted the first time a climb is locked or the equipment is used. New Kits cannot be crafted or listed; an old
  listing can still be bought or taken back.
- Not there yet: the guiding lantern, and equipment on the Market.
- A season keeps the Tower rules it was made with: equipment starts with the first Tower v3 season.

## The guiding lantern

A step weakens the monsters of one 5-floor zone by 6% (HP and damage), max 10. It is crafted, not given for losing: 3
light shards (floors cleared in the zone you stopped in, plus up to 2 for monster HP taken; a forfeit gives 0), 1 light
core (a finished Arena run of at least 3 fights, win or lose: giving up at once gives none, owner 2026-12-03), 20 wood
and 20 ore [I]. Beating the zone's boss takes a step off. One core a game day. Shards come from counted climbs only, from the zone the team stopped in. The lantern also works in
practice (not the taster); boards and the weekly Moonstone run the same climb at full strength. Cores and shards are on
the account and are not traded. F15-20 are not
guaranteed for the weakest teams (owner).

## What the simulations say

These runs used the curve before 2026-12-24; the numbers on the v3 curve are in `docs/FACTS.md`.

600 bot teams (hard bot builds, C7 Seals, 8 days each; the run strength is the team's mean progress without equipment),
F20 cleared by the top 30% of teams, rules 3 in this engine: none 40%, T2 84%, T3 without specials 96% (scratch run),
T3 at the lowest specials 98%, T3 at the best 99%. On Fair a T3 team equals a T2 team (84%).

Fitted on the same teams: logit P(F20) = -6.48 + 2.80 z + 7.53 ln(1+HP) + 6.18 ln(1+attack) + 3.84 ln(1+boss) +
2.38 ln(1+stagger) + 2.25 ln(1+normal) + 4.50 ln(1+low) + 9.89 ln(1+front) + 1.52 ln(1+bar) + 1.06 ln(1+ration),
where z is the normal quantile of the team's strength.

New-player bots (starters, easy bot, no Seals, builds that never improve) on rules 2 pass F5 in 0-2% of 21-day careers;
on this curve with the lantern and drop-only equipment at 50% a boss clear (guarantee 10, F20 3) 100% pass F5, F10 60%
by day 21 and 85% by day 42. These are bots and guesses, not players: measure after the playtest.
