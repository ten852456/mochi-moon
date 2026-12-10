# Off-chain closed playtest: what is in `main`, what waits

2026-12-10. Owner's brief: "move toward a stable, playable release". Do not change on-chain rules or Rust. Do not work
on hero or build balance. Report what is deferred.

## Merged into `main` (in this order)

| PR | What |
|---|---|
| #118 | Arena modes on the moon (mode picked on the moon, a sky per mode) |
| #119 | Tower sky and walls change colour as it rises |
| #120 | In-game music with recorded instruments, one Tower piece per zone |
| #121 | Each 5-floor Tower zone has its own room look |
| #124 | Market screen: tabs, categories, search, filters, sort, item sheet with confirmations |
| #125 | Moon Gift: daily reward (7-day track, server-day claims) |
| #127 | Daily Event: one rule a day for off-chain Casual and Sprint runs (never Ranked, never on chain) |
| #128 | Tower boss reward banners, hover cards for items, the climb as a hover drawer |
| #129 | Hero Book: inspect a build, compare in 2 steps before replacing; Tower team drag and drop |
| #114 | Landing page: a more inviting page |
| fix/offchain-playtest | "Play without a wallet" on the wallet screen; Tower slot fix; equipment-mode API tests |
| #116 | Release v0.0.10 notes and version (last) |

Conflicts were all additive and kept both sides: the FACTS change log, `farm.css`, and `package.json` / `ui.ts`
between #125 and #127 (both test files, both town rows, both loaders).

#127 changes `src/sim/` (`events.ts`, and a guarded field in `combat.ts` / `run.ts`). The guard is read only when an
off-chain Casual or Sprint run carries an event. The Rust parity run stayed bit-exact, so the on-chain engine is
unaffected. **JJ still reviews this diff** (CLAUDE.md: JJ reviews `src/sim/**`); the owner deferred that review.

## Held (not merged), and why

| PR | Why held |
|---|---|
| #126 Tower balance | Changes `src/sim/tower.ts` and `towerFight.ts` (Tower fight v1 → v2, new floor HP). The deployed on-chain program mirrors these rules, so merging would make the server and browser Tower disagree with the chain. It also changes balance. Both are out of scope for this task. |
| #117 On-chain follow-up | Admin season setup, a devnet season script and the per-wallet story. It expands on-chain features, which this task keeps as they are. |

## Deferred on-chain work (a later task)

What is merged needs no on-chain change. `npm run ts-to-rust` on the merged set (in a throwaway copy) left
`data.rs`, `farm_data.rs` and `tower_data.rs` identical, apart from line endings. The engine was bit-exact over 2,000
fights, runs, towns and Tower climbs (sim v23). The deployed program matches `main`.

1. **#126 and the Rust engine.** Before or with #126: run `npm run ts-to-rust`. It regenerates
   `onchain/engine/mochi-engine/src/tower_data.rs` (Tower fight v1 → v2, `FLOOR_HP_P`) and runs the parity tests. Then
   bump the Tower fight version, have JJ review, `anchor build`, and redeploy the program to devnet.
2. **JJ review** of #127's `src/sim/` diff (above) and of #126.
3. **#117** (admin season setup, `onchain/scripts/devnet-new-season.mts`): review and merge with the on-chain work.
4. **On-chain parity of new off-chain features:** Moon Gift, Daily Event, Moon Duel and the market are server-only
   and hidden in chain mode. Decide which ones come on chain.
5. Not tested in this task: any wallet or on-chain play (it needs Phantom signatures on devnet).

## Deferred balance work (a later task, from the 2026-12-10 audit)

- Classic sim (n 120): 5 of 10 heroes miss their 15–45% clear target (assassin 53%, knight 57%, pyro 64%,
  thornguard 63%, luckycat 51%). The same holds on `main` before these merges.
- Exploit search (`npm run exploit -- --quick`): a Knight stone-skin loop wins 93% against bots and champions. No
  single skill change brings it under 70%. A Thornguard poison engine wins 84%. Fix both before Ranked counts.
- Sprint pays 4.10 Stardust a minute against Classic's 4.03 (n 120). This breaks "a minute of Sprint never pays more
  than Classic". Rerun at n 400 before acting.
- Tower curve (#126's harness, with #126's floors): F20 is reached by 0% of casual and typical teams and 25% of the
  best. The boss banners from #128 advertise the F15 / F20 rewards up front.
- Equipment is strong: a test team climbed F14 without it and F20 with T2–T3 pieces.
- The sim tool scores Sprint against Classic's 10-win targets, so every Sprint hero shows "missed". That is a tool bug.

## After the merge: follow-up fixes (PR on `fix/playtest-followup`)

- Landscape phones (844×390): the hero pick's title bar (`.pk-top`) lay over the mode moon and its chip, so the mode
  could not be changed there. The bar now passes taps through outside its back button and name field.
- e2e scripts: the mode is picked on the moon (`session.pickMode`); `e2e.mjs`, `e2e-day`, `e2e-run-carry` and
  `e2e-retention` updated. `e2e-sprint.mjs` still checks the old run-length tabs (`.rules-tab`) and needs a rewrite.

## Running the playtest server

The market and Tower equipment are off unless switched on. A closed playtest server sets:

```
MOON_MARKET=on TOWER_GEAR=on PORT=… DATA_DIR=… npm start
```

The API checks run in both modes on fresh servers. Kit mode: market-api 27/27, tower-api 42/42. Equipment mode:
market-api 28/28, tower-api 44/44. tower-api uses up the per-IP new-town limit, so give it its own fresh server.

## Known design points (not changed)

- The "How was this run?" sheet opens after a run end at most once every 20 hours per browser. For a new player it
  covers the first run's end screen.
- The landing page sends players to `/play`, which is the on-chain game by default. A new visitor sees the wallet
  screen once and picks "Play without a wallet"; the choice is remembered.
