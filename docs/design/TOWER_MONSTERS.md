# Tower v2: the team against monsters (design)

Status: draft for the owner, 2026-12-01. Branch `feat/v51-tower-monsters`. Replaces the relay in `src/sim/tower.ts`
(v1: one hero at a time, 1-on-1 against a player's ghost build, Finisher swap, hand-off Seals).
Numbers marked [I] are first guesses for the harness (`tools/sim/tower.ts`) to tune.

## In one paragraph

All 3 heroes fight together against one designed monster per floor. The player sets the order **Front / Middle /
Back**: monsters hit the front hero first, and some moves hit everyone. Normal monsters are on most floors, a **mini
boss** on F5 and F15, a **grand boss** on F10 and F20. Bosses have a **stagger bar** that the team breaks with the
boss's 2 weak lines (its 2 resisted lines barely move it). A break stuns the boss, makes it take more damage and resets
its timed ultimate. HP carries from floor to floor and **resets every 5 floors**.

## The fight

- **Sides.** Left: up to 3 heroes, each runs its own build exactly as in the Arena (same skills, cooldowns, connect
  bonuses, triggers, engines, marks, relics, hero passives and ultimate). Right: one monster. Everything a hero's skill
  does to "the enemy" lands on the monster; self effects (shield, heal, haste, dodge) stay on that hero.
- **Order.** The team is `[front, middle, back]`. A hero who falls leaves the line: the next one moves up.
- **Monster targets** (per move):
  - `front`: the front hero standing (most moves).
  - `all`: every hero standing, at ×0.6 each [I] (AoE).
  - `back`: the back hero standing (a dive or a sniper move; rare).
- **Hero-on-hero effects stay simple in v2:** heals and shields are self-only, as in the Arena (no ally targeting yet).
- **Fatigue** works as in the Arena (from `fatigueStart(TOWER_DAY)`, or earlier on Crumbling), on both sides.
- **Win / lose.** The floor is cleared when the monster falls. It is lost when all 3 heroes are down (or at the time
  limit). No more "parts": one floor = one fight.

## Monsters

A monster is not a hero build. It has HP, a damage scale and a list of **moves**:

```ts
interface MonsterMove {
  id: string;
  cd: number;          // cooldown, ticks
  first?: number;      // first use at this tick (default: cd)
  target: 'front' | 'all' | 'back';
  hit?: number;        // damage
  times?: number;      // hits per use
  burn?: [dps, secs]; poison?: [dps, secs]; freeze?: secs; slow?: [pct, secs];
  shield?: number;     // on itself
  heal?: number;       // share of its max HP
  windup?: number;     // telegraph before it lands (ticks): the scene shows it
}
```

Moves run on their own cooldowns like hero skills; ties fire in list order. Freeze, slow and delay from heroes work on
monsters under the same caps as in the Arena (a boss is not freeze-locked forever).

### Kinds

| Kind | Floors | Stagger bar | Ultimate |
|---|---|---|---|
| Normal | every floor not below | no | no (some have one strong move) |
| Mini boss | F5, F15 | yes | 1 (timed or HP) |
| Grand boss | F10, F20 | yes | 1–2 (timed and / or HP) |

Which normal monster stands on a floor is drawn daily from a public seed (as the modifiers are), from a pool that
grows with the floor band (F1-4, F6-9, F11-14, F16-19). Floor modifiers (F11+) stay and apply to the monster.

## Stagger (bosses only)

- Each boss has **2 weak lines and 2 resisted lines**. They do **not** change damage; they change how fast the bar
  fills.
- **Filling.** Damage a hero deals to the boss (hits, DoT ticks, thorns, ultimates) adds the same number to the bar, ×
  the line of the skill that made it: weak ×2, normal ×1, resisted ×0.25 [I]. Freeze, slow and delay that land add a
  flat amount per second of control [I].
- **Bar size.** 30% of the boss's max HP worth of normal damage [I]. After 3 s without filling, the bar drains 5% of
  its size a second [I].
- **Break.** When the bar fills, the boss is **staggered** for 4 s [I]:
  - it does no moves (its move cooldowns pause);
  - it takes **+30% damage** [I];
  - its **timed ultimate cooldown starts over**, and a timed ultimate in its wind-up is **interrupted**.
- After a break the bar empties and the next one is ×1.5 bigger [I] (no chain-stagger).

## Boss ultimates

A boss can have both kinds.

| Kind | When | Stagger |
|---|---|---|
| Timed | its cooldown ends (for example every 20 s [I]), then a 2.5 s wind-up the scene shows | a break during the wind-up interrupts it; any break restarts its cooldown |
| HP | once, when the boss falls to a share of its HP (for example 50%) | cannot be interrupted; it lands even if the boss is staggered |

## The climb

- Floors F1-F20, one fight each, the next floor straight after.
- **HP carries** floor to floor inside a block of 5; **after F5, F10 and F15 every hero comes back at full HP**,
  fallen heroes included [I: or do fallen heroes stay down?].
- **Supplies.** Ration: at a floor start, every hero under half HP heals 30% (1 Ration). Spare Heart: when the last
  hero falls, the hero with the most max HP stands up at 40% and the fight goes on.
- **Gone:** the Finisher swap (no relay), the ghost pool (floors are no longer players' builds), the weekly Ruler (the
  boss's own weak and resisted lines do that job now), Gatekeeper and Hydra as hero builds.
- **Kept:** Pure / Fair / Full bands and Kit, floor modifiers, daily floors from a public seed, the server seed for a
  counted climb.

## Seals (proposal: they fire on a break)

There are no hand-offs any more, so the 5 hand-off Seals need a new trigger. Proposal: **when a boss is staggered,
every Seal on the team fires once**, from its holder. On normal floors they fire when a hero falls.

| Seal | v1 (hand-off) | v2 proposal |
|---|---|---|
| Ignite | burn carries to the next hero | on a break: 4 burn stacks on the boss |
| Venom | poison carries, enemy heals 20% less | on a break: 3 poison stacks, the boss heals 20% less for the floor |
| Frost | enemy starts frozen 0.8 s | the stagger lasts 0.8 s longer |
| Charge | next hero's first hit ×1.4 | on a break: each hero's next hit ×1.4 |
| Tailwind | next hero +20% speed 3 s | on a break: the team +20% speed for 3 s |
| Shield | next ally starts with a shield | at a floor start: the front hero gets a shield of 8% of their max HP |
| Mend | after a floor, the lowest ally heals | same |
| Tick | holder's top skill starts 30% charged | same |
| Riposte | enemy loses 5% when the holder tags in | on a break: the boss loses 5% of its max HP |
| Coin | +damage per clean floor | same |

## The monster list (first set, to change freely)

Names and moves are placeholders for the owner to rename. Art: painted in code first (like `towerArt.ts`).

**Normal**

| Monster | Floors | Moves |
|---|---|---|
| Puff Slime | F1-9 | Bounce (front); every 3rd use Splat (all, small) |
| Moon Bat | F1-9 | fast Bite (front), Evasive by nature (2 dodge) |
| Spore Cap | F1-14 | Spore cloud (all, poison) |
| Ember Imp | F1-14 | Fireball (front, burn), Hop (back) |
| Bone Knight | F6-19 | Slash (front), Guard (shield on itself) |
| Frost Wisp | F11-19 | Chill (front, slow), Hail (all, small freeze) |
| Thorn Beast | F11-19 | Maul (front, heavy), thorns on itself |

**Mini bosses**

| Boss | Floor | Weak / resisted | Ultimate |
|---|---|---|---|
| Big Mama Slime | F5 | weak ice, hit · resists poison, burn | timed: Body Slam (all, heavy) every 18 s |
| Lantern Wraith | F15 | weak wind, gold · resists ice, dodge | HP 50%: Soul Lantern (heals 15%, all heroes slowed) |

**Grand bosses**

| Boss | Floor | Weak / resisted | Ultimates |
|---|---|---|---|
| Gate Golem | F10 | weak hit, ice · resists burn, poison | timed: Earthquake (all, heavy) every 20 s · HP 40%: Harden (big shield) |
| Moon Hydra | F20 | weak burn, wind · resists hit, shield | timed: Triple Bite (front ×3) every 16 s · HP 66% and 33%: Regrow (heals 10%, a new head = +1 Bite per use) |

## Engine

- New file `src/sim/towerFight.ts`: a 3-against-1 fight loop. The hero side is adapted from `simulate()` in
  `combat.ts` (the same fighter rules, so a build plays the same as in the Arena), with each hero's foe = the monster
  and the monster's foe chosen per move. The monster side is new (moves, stagger, ultimates).
- `combat.ts` does not change: Arena fights, `SIM_VERSION` and the TS → Rust parity stay as they are. The Tower is PvE
  and off-chain (no Rust port), as in v1. The Tower gets its own `TOWER_VERSION` for climb replays.
- Deterministic like all `src/sim`: integers (ppm) and `Rng` only, no DOM / Node.
- Cost of the copy: a fix to a shared fighter rule in `combat.ts` must be copied into `towerFight.ts` by hand. A later
  refactor can make both use one core; it is not part of this change, because it would touch the parity-checked code.

## What else changes

- `src/sim/tower.ts`: floors from the monster list, the climb with HP resets every 5 floors, Seals on a break.
- Server `routes/tower.ts` and `validate.ts`: the team is `[front, middle, back]`, no Finisher share, no ghost pool.
- Tower panel (`towerUI.ts`): order picker, monster cards (moves, weak / resisted lines, ultimates), the climb log as
  one fight per floor.
- Climb scene (`towerScene.ts`, branch `feat/v51-tower-scene`): 3 heroes in a row facing the monster, the stagger bar,
  ultimate wind-ups. After the scene branch is merged.
- `docs/FACTS.md`: the Tower lines (v1 relay, ghost floors, Ruler) when this ships.

## Open questions for the owner

1. Seals on a break (table above): yes, or another idea?
2. On the 5-floor reset, do fallen heroes come back, or only the ones standing?
3. Do normal monsters get a small stagger bar too, or only bosses?
4. The monster names and moves above: OK as placeholders?
