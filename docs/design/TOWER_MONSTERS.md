# Tower v2: the team against monsters

Status: built on branch `feat/v51-tower-monsters` (2026-12-01), not live. Owner decisions of 2026-12-01 are in.
Replaces the v1 relay (one hero at a time, 1-on-1 against a player's ghost build, Finisher swap, hand-off Seals).
Numbers marked [I] are first guesses tuned once with the harness (`npx tsx tools/sim/tower.ts`); monster names and
moves are placeholders for the owner to change.

Code: `src/sim/towerFight.ts` (the fight), `src/sim/monsters.ts` (the monster list), `src/sim/tower.ts` (floors and
the climb), `src/server/routes/tower.ts`, `src/web/features/tower/towerUI.ts`, tests in `tests/tower-check.ts`.

## In one paragraph

All 3 heroes fight together against one designed monster per floor. The player sets the order **front / middle /
back**: monsters hit the front hero first, and some moves hit everyone or jump to the back. Normal monsters on most
floors, a **mini boss** on F5 and F15, a **grand boss** on F10 and F20. Every monster has a **stagger bar** that the
team fills with damage; its **weak lines** fill it faster and its **resisted lines** slower (they never change
damage). A full bar staggers the monster: it stops, takes more damage, and its timed ultimate starts over. Every heal
and shield a hero makes also gives each ally 50%. HP carries from floor to floor; after every 5th floor the heroes
still standing heal to full and **the fallen stay down**.

## The fight

- **Sides.** Left: 3 heroes, each runs its build exactly as in the Arena (skills, cooldowns, connect bonuses,
  triggers, engines, marks, relics, hero passives and ultimate; `towerFight.ts` builds them with `combat.ts`
  `makeFighter`). Right: one monster. Everything a hero's skill does to "the enemy" lands on the monster.
- **Order.** `[front, middle, back]`. A hero who falls leaves the line and the next one moves up.
- **Monster targets** per move: `front` (the front hero standing), `all` (every hero standing, at ×0.6 each [I]),
  `back` (the back hero standing).
- **Allies share heals and shields (owner, 2026-12-01).** Every heal and shield a hero makes on itself also gives each
  other standing ally 50% of it (the ally's own healing cuts apply: poison, wounds). The shared part does not count
  toward the ally's own ultimate triggers. Start-of-fight shields (hero passives, relics) are not shared.
- **Fatigue** starts at 60 s in a Tower fight [I] (a boss fight runs longer than an Arena fight); the monster takes ×3.
- **End.** Cleared when the monster falls; lost when all 3 heroes are down (after any Spare Heart) or at 90 s. A double
  KO (the monster and the last hero fall on the same tick, e.g. to fatigue) is a clear, and no Spare Heart is spent
  (Codex review, 2026-12-01; before, it was a loss without a heart and spent the heart with one).

## Monsters

A monster has HP and a list of moves (`monsters.ts`): each move has a cooldown, a target and effects (hit, burn,
poison, freeze, slow, a shield or heal on itself, thorns on itself). Units are shares of a hero's base HP on the
Tower day, × two global knobs in `towerFight.ts`: `MONSTER_HP` ×2.2 and `MONSTER_ATK` ×3 [I]. Floor scale: HP +5% and
damage +3.5% per floor [I] (since 2026-12-10 a steeper table, `TOWER_BALANCE.md`). Freeze, slow and delay from heroes work on monsters under the Arena's control caps.

| Kind | Floors | Weak / resisted lines | Ultimate |
|---|---|---|---|
| Normal | not below | 1 / 1 | no |
| Mini boss | F5, F15 | 2 / 2 | 1 (timed or HP) |
| Grand boss | F10, F20 | 2 / 2 | 2 (timed and HP) |

Which normal monster stands on a floor is drawn from the public day seed, from the monsters allowed on that floor,
never the same one twice in a row. Floor modifiers (F11+) stay and apply to the monster.

## Looks of the normal monsters (2026-12-02)

The owner asked for new colours and slightly changed names by reuse, instead of the same monster again. Every normal
monster has 4 looks: the same body, rig, moves, stats, weak and resisted lines; another palette, a name that keeps the
family word, and at most one small extra part. Display only: the sim, the server, the draw, `SIM_VERSION` and saved
climbs know only the monster's id. Bosses have one look. The game still has 7 normal monsters and 4 bosses.

One table and one helper, `src/web/features/tower/mobLooks.ts`: `mobLook(monster, floor, tower)` gives the look and the
name, used by the floor list, the floor card, the climb scene, the room and wall labels, the climb log, the result and
the panel beside the scene. The floor card and that panel also name the family ("ตระกูลสไลม์ / Slime family"), so what
a player learned about one look holds for the others.

**Which look.** Going up from F1, each meeting with a monster takes the first look not met yet today: the zone's own
looks, then the spare, then the others; once all four were met, the one met longest ago. Only the floors below count,
so a climb's log (which starts at F1) gives the same looks as the whole tower.

| Monster (weak / resists) | Own look | Second | Third | Fourth |
|---|---|---|---|---|
| Slime (hit / poison) | สไลม์ฟู · Puff Slime, F1-5 | สไลม์น้ำค้าง · Dew Slime, F1-5: sky blue, a sprout | สไลม์ดินเผา · Clay Slime, F6-10: ochre, two stones | สไลม์หินจันทร์ · Moonstone Slime, F6-10: pearl lavender, a gold crescent |
| Bat (wind / hit) | ค้างคาวจันทร์ · Moon Bat, F1-5 | ค้างคาวกลีบดอกไม้ · Petal Bat, F1-5: pink, a flower | ค้างคาวถ้ำ · Cave Bat, F6-10: brown, glowing eyes | ค้างคาวราตรี · Midnight Bat, F6-10: navy, stars on the wings |
| Spore (burn / poison) | เห็ดสปอร์ · Spore Cap, F1-5 | เห็ดมอสผา · Mossy Spore, F6-10: stone grey, moss | เห็ดผี · Ghost Spore, F11-15: pale teal, glowing spots | เห็ดจันทร์เสี้ยว · Crescent Spore, spare: indigo, crescents |
| Imp (ice / burn) | อิมป์ถ่านไฟ · Ember Imp, F1-5 | อิมป์หินไฟ · Cinder Imp, F6-10: ash grey, glowing cracks | อิมป์โคมไฟ · Lantern Imp, F11-15: gold, a lantern on the tail | อิมป์ทับทิม · Ruby Imp, spare: crimson, a gem |
| Bone Knight (hit / dodge) | อัศวินกระดูก · Bone Knight, F6-10 | อัศวินกระดูกผี · Spirit Bone Knight, F11-15: teal, a soul in the ribs | อัศวินกระดูกเงิน · Silver Bone Knight, F16-20: silver, a crystal crest | อัศวินกระดูกสนิม · Rusty Bone Knight, spare: rust, dents |
| Wisp (burn / ice) | ภูตน้ำค้าง · Frost Wisp, F11-15 | ภูตหมอก · Mist Wisp, F11-15: grey lilac, a swirl | ภูตหิมะ · Snow Wisp, F16-20: deep blue, a snow cap | ภูตแสงเหนือ · Aurora Wisp, F16-20: green to violet, a star |
| Beast (poison / shield) | อสูรหนาม · Thorn Beast, F11-15 | อสูรหนามกุหลาบ · Rose Beast, F11-15: rose, a red rose | อสูรหนามจันทร์ · Moonlit Beast, F16-20: steel blue, a gold crescent | อสูรหนามมุก · Pearl Beast, F16-20: cream, pearls |

Colours must not lie about the element: what is weak to burn never looks made of fire (no warm glow on spores and
wisps), what is weak to ice never looks frozen (imps stay warm and keep the flame), what is weak to poison never wears
the game's poison violet (beasts).

**Memory.** A look is baked the first time it is shown; looks share face textures unless the eye colour differs.
Measured over 20 daily towers (headless Chrome, canvas 2x, 4 bytes a texel, every normal floor's rig built once): 3.2 MB
of monster textures before (7 sets), 6.8 MB on average and 7.4 MB at most now (16 sets); 0.4 MB on F1 as before. The
scene's other textures are 35 MB. Bake time for a whole tower 22 → 48 ms, the worst single monster 8 ms.

**The bosses' portraits** (`bossPortrait.ts`): the HTML screens show each boss's own rig instead of its emoji, and the
scene's texts name a boss without the emoji. The rig is built on a small paper stage (Canvas 2D in place of the Phaser
scene), posed at rest and painted once into a 96 px picture, the first time a screen asks for it. Measured in headless
Chrome: 5 to 12 ms a boss, about 30 ms for all four; the rig's textures (at most 1.1 MB, the golem) are let go right
after; what stays is four 96 px pictures (about 58 KB as data URLs, 0.14 MB decoded).

Test: `tests/mob-looks-check.ts` (part of `npm test`).

## Stagger

- **Filling.** Damage a hero deals to the monster adds to the bar, × the line of what dealt it: weak ×2, normal ×1,
  resisted ×0.25 [I]. A skill counts as its own line, burn and poison ticks as burn / poison, an ultimate and thorns as
  the hero's line. Freeze and delay that land add 3% of the bar per second of control [I] (slow does not).
- **Size.** 50% of max HP for a normal monster, 45% for a boss [I]. After 3 s without filling it drains 5% of its
  size a second [I].
- **Break.** The monster is staggered for 4 s [I]: no moves, it takes +30% damage, its timed ultimate's cooldown starts
  over and a wind-up in progress is interrupted. The next bar is ×1.5 bigger [I].

## Boss ultimates

| Kind | When | Stagger |
|---|---|---|
| Timed | its cooldown ends (10-12 s [I]), then a wind-up (Big Slime 1 s, Golem 2.5 s, Hydra 4 s [I]) | while it winds up the monster is open: hits fill the bar ×2.5 [I]; a break during the wind-up interrupts it; any break restarts its cooldown |
| HP | once at each HP share in its list | cannot be interrupted; it lands even while staggered |

The first tuning had 16-20 s cooldowns: breaks came more often than that, so timed ultimates almost never fired (10
wind-ups in 180 boss fights). At 10-12 s there were 84 wind-ups and 40 interrupts: the race is real.

Interrupt rate (owner, 2026-12-01: a team that goes for it stops about 2 in 3, and about 1 in 3 lands). Harness, 14
days × 40 teams, wind-ups interrupted / landed (the rest are cut off when the fight ends):

| Boss | Before (2.5-3 s wind-up, bar ×1) | Now (bar ×2.5 during a wind-up, per-boss wind-up) |
|---|---|---|
| Big Slime (F5) | 84% / 16% | 65% / 33% |
| Golem (F10) | 51% / 42% | 70% / 24% |
| Hydra (F20) | 22% / 71% | 64% / 29% |

Climb medians and F20 rates did not move (F20: 0-4% by team). `npx tsx tools/sim/tower.ts 14 40` prints these lines.

## Seals: they fire on a break (owner, 2026-12-01)

Every Seal of a hero still standing fires when the monster's bar breaks (normal monsters have bars too). Shield, Mend,
Tick and Coin work around the fight.

| Seal | v2 |
|---|---|
| Ignite | on a break: 4 burn stacks on the monster |
| Venom | on a break: 3 poison stacks; the monster heals 20% less for the rest of the fight |
| Frost | on a break: the stagger lasts 0.8 s longer |
| Charge | on a break: each standing hero's next hit ×1.4 |
| Tailwind | on a break: the team +20% speed for 3 s |
| Riposte | on a break: the monster loses 5% of its max HP |
| Shield | at a floor start: the front hero gets a shield of 8% of their max HP |
| Mend | after a floor: the lowest ally heals |
| Tick | at a floor start: the holder's top skill starts 30% charged |
| Coin | +damage per clean floor (no supply used) |

All × the Seal's grade, roll and mutation as before (`sealScale`).

### Seal link (owner, 2026-12-10: "Seals as synergy")

A Seal links with the skills of its own line in the wearer's Hero Book build: **2+ skills of that line = ×1.25, 4+ =
×1.5** on top of `sealScale` (`sealLink`, `SEAL_LINK_AT`, `SEAL_LINK_P`; every copy counts). It teaches "give the Frost
Seal to your ice build". The climb log marks a linked Seal's tokens (`link: 1 | 2`); the Tower team, Hero Book and Hero
Hall show a 🔗 pill (dim `n/2` until linked). Ported to `tower.rs` (`seal_link`); the fight itself is unchanged.

## The climb

- 20 floors, one fight each. **HP carries.** After F5, F10 and F15 the heroes still standing heal to full; **the
  fallen stay down (owner, 2026-12-01)**, so a hero lost on F12 is gone until the end of the climb.
- **Ration:** at a floor start, one Ration heals every standing hero under half HP by 30%. **Spare Heart:** inside a
  fight, when the last hero falls, the hero with the most max HP stands up at 40% and the fight goes on.
- **Gone from v1:** the Finisher swap, the ghost pool (floors are no longer players' builds), the weekly Ruler (each
  boss's weak and resisted lines do that job), the relay "parts" in the log.
- **Kept:** Pure / Fair / Full bands and Kit, floor modifiers, daily floors from a public seed, the server's seed for
  a counted climb, rewards, the board, what-if (Seals moved one slot).

## Harness (first tuning, 7 days × 40 bot teams, Fair band, C7 Seals, T2 Kit, 2 Rations + 1 Spare Heart)

| Team (front → back) | Median | F10+ | F20 |
|---|---|---|---|
| burst (duelist, chrono, assassin) | F14 | 86% | 0% |
| freeze (knight, witch, assassin) | F14 | 95% | 0% |
| bulwark (knight, sage, berserker) | F14 | 95% | 0% |
| gold (knight, luckycat, pyro) | F11 | 86% | 0% |
| rot (thornguard, pyro, assassin) | F8 | 23% | 2% |

Walls: F10 (Golem), F15 (Wraith), F20 (Hydra; teams arrive with 1-2 heroes because the fallen stay down). Normal
fights last about 10 s, mini bosses 18 s, grand bosses 30 s, with 1-2 breaks. Rot is weak because both early bosses
resist burn and poison: by design, but worth a look. v1 had medians F13-15 and F20 in 0-11% of climbs.

## Engine notes

- `combat.ts` only gained `export` on helpers (`makeFighter`, `Fighter`, a few constants); no rule changed, so Arena
  fights, `SIM_VERSION` and the TS → Rust parity are as before. The Tower is PvE and off-chain: no Rust port.
- The hero half of `towerFight.ts` follows `simulate()` rule for rule: a fix to a shared fighter rule in `combat.ts`
  must be copied there by hand. A later refactor can give both one core; it was left out because it would touch the
  parity-checked code.
- `TOWER_FIGHT_VERSION` (1) marks the fight rules for saved climbs. A climb log stores each floor's full fight input,
  so `replayFloor()` re-runs it with every event (for the climb scene).

## The climb scene

Built on this branch (merged from `feat/v51-tower-scene` and reworked for v2): the climb plays floor by floor from F1
with the team against a big monster, from `replayFloor()` events: intent, weak / resisted icons, stagger bar, pie
ultimate icons, cut-ins, breaks, a team panel, graves where heroes fell. Details in `docs/design/TOWER_SCENE.md`.
`TSnap.ult` (each hero's and monster ultimate's progress) was added to the fight's events for it; display only, the
fight rules and results are unchanged.

## Not built yet

- More monsters (all 11 have rigs today, `docs/design/RIGS.md`)
  per floor band, a monster page in the panel beyond the tooltip.
- Tower and boss music.
