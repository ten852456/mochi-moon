# Tower UX: items, stats and the climb flow (2026-12-02)

Owner: "make the items, equipment and the various stats clear, and playing the Tower still feels odd". Display only:
no rule, number or server change (`SIM_VERSION` 22). Code: `src/web/features/tower/towerUI.ts`,
`src/web/features/town/{itemFacts,itemCards,vaultUI}.ts`, `src/web/features/market/marketUI.ts`,
`src/web/styles/{tower,items}.css`. Tests: `tests/item-check.ts` (npm test), the `tower` section of `tests/e2e/e2e.mjs`
and the Tower steps of `e2e-keys.mjs`.

## The audit (a new and a built-up player, 390x844, 844x390, 1280x720), worst first

| # | What was wrong | Now |
| --- | --- | --- |
| 1 | The climb button was about 1,000 px down on a phone, under rules, taster, team and supplies | Fixed: a bar pinned to the bottom of the window: Practice, and a big gold Counted climb with what it costs and what is left |
| 2 | The climb scene on an upright phone: 180 px of arena over 600 px of empty panel, the site header on top | Better: 20% bigger arena, no site header, the panel shows progress pips, the floor's monster with its weak lines, and the team with gear. The canvas itself stays 640x300 |
| 3 | After a climb the window opened at the top; the result was out of sight and there was no next step | Fixed: the result is its own step (Enter or the gold button goes on to the team) |
| 4 | The result never said which weakness was missing, who fell, or what to try | Fixed: the monster, its HP left, its weak lines with ✓ / ✗ for the team, who was already down, the modifier, up to 3 things to try |
| 5 | "C7" and "Kit T2" with no explanation; hover-only `title` tips | Fixed: icon, name, one line with real numbers, and an explain card everywhere |
| 6 | HP and attack with gear were shown nowhere | Fixed: "290 → 325 (+12%)" on team cards, Kit rows and the Hero Book |
| 7 | Floor moves, modifiers and weak lines only on hover; names hidden on phones | Fixed: floors by zone, boss crowns, a card per floor |
| 8 | Team controls overlapped on phones; no swap with a full team | Fixed: one row per hero on phones; tap a hero, then a bench hero, to swap |
| 9 | The Hero Hall's Seals: a wall of buttons | Better: Crack, Glow and Dissolve fold under each Seal, heroes are small faces. Still a long list with many Seals (no filter yet) |
| 10 | Market rows with no icon or effect | Fixed |
| 11 | Pure / Fair / Full unexplained; the closed Tower was one line | Fixed: one line per column; the closed Tower shows both ways to open it with progress |

Left for later: a filter or sort for Seals; the climb scene's fixed 640x300 canvas on upright phones; one-tap
Dissolve still asks nothing (it is folded away now).

## The flow

Tabs: **Climb**, **Floors** (phones; a wide window shows them beside the team), **Gear** (Kit, workshop, Seals), **Board**.
Climb = 1 team and order, 2 supplies, then the pinned bar (3). A climb plays in the Tower scene and comes back to the
result (4), then to the team. Keys: Enter counted climb / next, P practice, A auto team (`KEYBOARD.md`).

Each place in the order says who gets hit, with today's numbers: front first on every floor, middle only by moves on
everyone, back by moves that jump (counted from today's monsters).

## Items and stats

- `itemFacts.ts` has the words; every number comes from the sim (`sealScale`, `BREAK_SEAL`, `SEAL_C7`, `kitMult`,
  `BAND_CAP`) and the shared rules (`vault.ts`, `craft.ts`). It has no DOM, so `tests/item-check.ts` reads all of it in
  both languages.
- `itemCards.ts` draws icons, chips and the card. Mark anything with `data-item="seal:…|kit:…|supply:…|res:…|rule:…"`
  (`itemAttr`); a screen adds its own kind with `registerCard` (the Tower's floors).
- The card: what it does, where it works ("never in the Arena or Ranked": Arena equality), how many you have, how to
  get more. Mouse: hover, click pins it. Touch: tap, or press and hold on a button. Keys: Enter / Space on it; Esc
  closes the card before the window.
- HP is the Save's max HP on the Tower fight day (the sim computes it), attack is 100% for the build alone; both show
  base → with Kit, capped at the Full band like a climb.
