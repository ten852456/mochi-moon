# The showcase: the whole new town in about 15 minutes

A guided version of the new town for reviewers and first-time players. Knight Mochi shows one place after the other,
the next thing to tap is lit, and the waiting times are cut to seconds or a few minutes. Branch: `feat/showcase`
(it is `feat/hex-mode` plus the showcase). It is not on the live game.

## Start it

```bash
git fetch origin && git checkout feat/showcase
npm install
npm run build
npm run showcase
```

Open **http://localhost:18490/showcase** in a browser. No wallet or account is needed.

- `/showcase` always starts a **new game**. To go on with the same game after a reload, open `http://localhost:18490/play/`.
- On a phone in the same Wi-Fi: `http://<the computer's IP address>:18490/showcase`.
- Another port: `PORT=18495 npm run showcase`. Stop it with Ctrl+C.
- Its saves are in the computer's temp folder (`mochi-showcase`), never in the game's own data.
- Language, sound: the gear on the top right.

## How to play

Tap what is lit. Anything else answers with a "wrong" sound. Knight Mochi's card (top left on the map) says the next step.

1. **Guild:** pick 2 heroes.
2. **Lumber Yard:** repair it, send a hero to chop wood, collect.
3. **Arena:** take your other hero in and win 3 fights (the full game needs 10). Tap a skill card, put it on a bright
   hexagon, then Fight; the fight plays by itself. Skills side by side make Combos. In the Market, buy the hero's 3 own
   items to unlock the Ultimate. The hero wins a first star, or is gone forever when the hearts run out.
4. **Training Ground:** three friends move in with gifts. Send your own hero to train; level 10 gives a new star.
5. **Tower:** put the three friends on the stage and press Start. They climb by themselves; watch them live.
6. **Hatchery and Dressing Room:** hatch the egg, dress up a hero.
7. **Guild:** call a new hero type (the first one is free).
8. **Leaderboard, Hero Hall, Market:** see the best teams, make room for more heroes, buy a trained hero.
9. **Ritual:** opens with the first 5-star hero. One hero is given up to pass a trait to another.

## What to look at

- **One job at a time:** a hero who works, trains, climbs or is for sale is greyed out everywhere else and marked
  "Currently ...". Call them back first.
- **Different from the full game:** short waits, 3 wins instead of 10, easier Arena opponents chosen by the server, the
  friends and their gifts, and a first Tower climb that is made to beat the first boss.
- **Not final:** the balance (prices, times, strength).
