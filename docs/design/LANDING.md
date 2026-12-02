# The landing page (2026-12-02)

Owner: rework the front page with moving pictures, arranged well, so it looks like an interesting web game; look at how
others do it. Code: `src/web/landing/` (`landing.ts` page, `arena.ts` the fight on the first screen, `motion.ts` clips,
parallax and the monsters' taps). Client only, no sim or server change. Tests: `tests/e2e/e2e-site.mjs`.

## What other pages do (opened 2026-12-02, desktop and phone, nothing submitted)

| Page | First screen | What we took |
| --- | --- | --- |
| [Teamfight Tactics](https://teamfighttactics.leagueoflegends.com/en-us/) | muted looping gameplay under the logo, one sentence, one Play button, 364 words | the game moving behind one button, repeated lower |
| [Cult of the Lamb](https://www.cultofthelamb.com/) | looping key art, big logo, ~253 words | few words; a cookie bar hides it: none here |
| [Slime Rancher 2](https://slimerancher.com/) | bright characters around the logo, buttons at y≈330 | the characters are the picture |
| [Brawl Stars](https://supercell.com/en/games/brawlstars/) | store badges, six autoplaying clips, a cookie wall | short clips instead of paragraphs |
| [AFK Journey](https://afkjourney.farlightgames.com/) | a big character scene and store badges | a cast section |
| [Backpack Battles (Steam)](https://store.steampowered.com/app/2427700/Backpack_Battles/) | trailer first, one sentence, looping clips below | real gameplay, one caption each |
| [Super Auto Pets (itch)](https://teamwood.itch.io/super-auto-pets) | one Run game button | nothing between the visitor and Play |
| [The Bazaar](https://www.playthebazaar.com/) | still "Loading…" after 6 s, cookie box | the opposite: the page is up before the fight code loads |
| [Melvor Idle](https://melvoridle.com/) | logo and a list of sign-in links, little game | show the game first |
| [Poki](https://poki.com/), [CrazyGames](https://www.crazygames.com/) | tiles, nothing to read | Play in one tap |

Also read: CrazyGames, [getting to the first frame](https://docs.crazygames.com/resources/getting-to-the-first-frame/)
(1 s is fine, 10 s loses attention) and Poki,
[what makes a high quality browser game](https://poki.com/blog/what-makes-high-quality-browser-game) (show the core
gameplay at once; a smaller, faster start converts better). Motion was noted from the pages' markup and stills; the
videos were not watched. cookierunkingdom.com did not resolve.

## Choices

- **The first screen is a real fight.** `arena.ts` makes two bot builds (`aiBuild`), runs the game's own `simulate` and
  plays the log back with the heroes' own pictures (no Phaser). The caption says the builds are bots'. Ten hero buttons
  send a hero in. The fight's code is a dynamic import after load.
- **Show, don't tell.** Five recordings of the real game (town, shop, fight, Tower boss, a run's Seal), per language,
  with a still under each. Fetched whole and played from a blob: the static server has no byte ranges (Safari needs
  them for a video URL).
- **The cast.** Ten heroes (tap: cast pose, style, ult) and the eleven Tower monsters from their real rigs (hover or tap:
  their attack), as sprite strips, so no Phaser here either.
- **Less text.** Fair play, the planned ways to earn, onchain testing, roadmap, FAQ, waitlist and links stay, shorter.
  Planned things sit only under "Planned, not live yet" and "Not yet".
- **Still and complete.** With `prefers-reduced-motion` nothing moves and every picture shows; nothing waits for a
  scroll script to be seen. Data saver and browsers without VP9 keep the stills.

## Budgets (phone 390x844 at 4x CPU, local server, 3 runs each)

| | before | after | budget |
| --- | --- | --- | --- |
| own transfer, first view (external fonts on top) | 582 KB (+78) | 491-522 KB (+99) | 900 KB |
| first paint | 912-1176 ms | 1068-1308 ms | |
| interactive | 1176-1372 ms | 1437-2616 ms | about 3 s |
| long tasks starting after load | none | up to 61 ms | none over 100 ms |
| layout shift | 0.001 | 0.026 | < 0.1 |
| whole page scrolled, own transfer | 967 KB | about 2,080 KB | |
| page height | 15,886 px | 8,614 px | |

Not better: interactive is later (a first-fight task of 51-61 ms lands about 1 s after load, which the measure counts),
first paint is a little slower, layout shift is higher, and scrolling the whole page costs twice as much
(the five clips load as they come near). The long tasks at start (about 640-740 ms at 4x) and around load (146-241 ms, was 174-265) are about as they were.
Picking a hero at 4x: tasks of 56-74 ms. Desktop
scroll: 172-180 fps headless (not locked to a screen), p95 5.7 ms, about the same as before.
