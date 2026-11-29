# v5.1 playtest server

How to run the v5.1 prototype for the playtest (build plan tasks 18 and 19; design: claude.ai doc "v5.1 Core loop",
"First playable prototype" and "Playtest plan"). The playtest gets **its own deployment**. Live (`mochi-list`) and
staging (`mochi-staging`) keep their settings. Railway settings are the owner's call (CLAUDE.md).

## Settings

| Variable | Playtest value | What it does |
|---|---|---|
| `SEASON` | `pt1` (a new name per playtest) | A fresh season: new boards, new Tower floors, a new Bright serial count |
| `TEST_CLOCK_SCALE` | `2` | The account store's day and week run 2× fast: a "week" is 3.5 real days, so Seal claims, climbs and the weekly Moonstone reset twice a real week |
| `FARM_TIME_SCALE` | `2` | The town runs 2× fast, about 2 town days per real day (the design's "compressed town clock") |
| `MOON_MARKET` | `on` | Opens the fake Moon Market (play money, bot traders) and makes weekly Moonstone tradable |
| `ADMIN_TOKEN` | 32+ random characters | /admin (the v5.1 tab has the playtest numbers) and the admin grants below |
| `DATA_DIR` | the deployment's own volume | Never share a volume with live or staging |

A 3-week season: start it with a new `SEASON` and end it by changing `SEASON` again after 3 real weeks. That is
6 compressed weeks at `TEST_CLOCK_SCALE=2`.

## Testers

- Everyone starts with **$10.00 of test money** (not real money).
- Whale-role testers (3-5) get **$150** by admin grant:
  `POST /api/admin/vault/grant {playerId, grants: [{kind: 'balance', cents: 14000}]}` with `Authorization: Bearer <ADMIN_TOKEN>`.
- Bots and internal testers can get Hero Book Saves without playing runs:
  `{kind: 'save', hero: 'witch', seed: 1}` (a hard bot build). Other grant kinds: `seal`, `kit`, `supply`, `moonstone`,
  `offer` (`src/server/routes/vault.ts`).

## What to watch

`/admin` → **v5.1** tab:
- Seal claims and equips; Saves kept and replaced.
- Tower climbs: median floor, F20 clears, share of Tower losses followed by an Arena fight within 15 min (target 25%+), share of climbs that changed the setup (target 30%+).
- Crafts by item; Crack steps, successes and Brights; market trades.
- Moonstone sold, Cracked and burned.
- Ranked and Casual pick share (no line under 5%).
- The stock of every currency per day (stardust under 3k, crystal under 150, unsold Moonstone under 2 per player).

`/admin` → **Economy**: mint and burn per resource, Moonstone included.

## Checks before inviting testers

```bash
npm run typecheck && npm run lint && npm test && npm run build
# against the playtest server (not live, not staging):
ADMIN_TOKEN=… BASE=https://<playtest host> npm run tower-api   # needs FARM_TIME_SCALE=3600 for its craft part: run it locally instead
ADMIN_TOKEN=… BASE=http://localhost:18xxx npm run market-api   # a local server with MOON_MARKET=on
```

The API checks create their own test players and write to the server they run against. Run them on a local server
or a fresh playtest deployment before testers join, never on live or staging.
