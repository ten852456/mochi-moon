# The landing page (2026-12-02)

A light page. Code: `src/web/landing/` (`landing.ts`, `landing.css`, `siteFacts.ts`). Client only, no sim or server
change. Tests: `tests/e2e/e2e-site.mjs`.

A first version (PR #70, not merged) played live fights and five videos. Owner, 2026-12-02: not if it is slow; a
background that moves a little, such as a pattern, is enough; keep the old page or make something better. So the rule
for this page: no row of the measure below may be worse than the old page.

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

- **Still art, one quiet movement.** The first screen is one picture of the game's own heroes and two bosses (three
  files: compact for phones, wide, wide for big screens; preloaded) over a night pattern (one 2 KB SVG tile: moons,
  stars, mochi, petals) that drifts by `transform` only. It stops when the hero is out of view or the tab is hidden, and
  never starts with `prefers-reduced-motion` or save-data. A bob for the heroes and a twinkle were left out.
- **No game code.** `siteFacts.ts` reads the numbers and names from the sim when the page is built (`vite.config.ts`
  puts them in `__SITE__`), so they cannot be stale and the browser gets about 10 KB of script (gzip). Feedback, which
  does need game code, loads on its tap.
- **Real game pictures, as stills** (town, shop, fight, Tower boss, a run's Seal; per language), lazy. Heroes and
  monsters are one sheet each, lazy. The fight and Tower pictures show bots or our own test player.
- **YouTube only after a tap** on a still.
- **Text that does not move.** System fonts are measured to Kanit and Mitr (`size-adjust`), and the first screen's lines
  have fixed boxes; two Kanit weights instead of five.
- **Less text.** Fair play, planned ways to earn, onchain testing, roadmap, FAQ, waitlist and links stay, shorter.
  Planned things sit only under "Planned, not live yet" and "Not yet". Contrast at the worst
  pixel behind the text, four sizes: small text at least 4.9:1, the headline at least 3.9:1.

## Measure: main (616558f) and this page, 5 alternating runs each

Phone 390x844 at 4x CPU and desktop 1280x720, local server, the same script. Median (range).

| | main | this page |
| --- | --- | --- |
| first paint | 1156 ms (1136-1620) | 788 ms (672-932) |
| interactive | 1300 ms (1136-1620) | 1006 ms (788-1206) |
| long tasks, total | 946 ms (788-1442) | 575 ms (438-653) |
| longest long task | 672 ms (667-1052) | 425 ms (327-504) |
| long tasks starting after load | none | none |
| blocking time after first paint | 0 ms (0-67) | 72 ms (0-99) |
| layout shift | 0.0010 (0.0010-0.0013) | 0.0002 (0-0.0002) |
| first view, own transfer | 583 KB | 260 KB |
| first view, fonts and other outside | 78 KB | 61 KB |
| whole page scrolled, own transfer | 838 KB | 453 KB |
| page height, phone | 15,886 px (16,365 after scrolling) | 7,979 px |
| phone scroll: long tasks | none | none |
| desktop scroll, first pass | 175 fps, 1-2 frames over 33 ms | 180 fps, none over 33 ms |
| desktop scroll, second pass | 180 fps | 180 fps |
| desktop layout shift | 0.0006 (0.0006-0.0013) | 0.0002 |
| desktop longest task | 129 ms (120-153) | 71 ms (65-82) |

One row is higher: blocking time after first paint. The same kind of task (the fonts arriving) is shorter here
(111-194 ms, was 117-390), but the first paint is now earlier, so it falls after it instead of before. Desktop
frames are headless (about 180 Hz, not a screen's).
