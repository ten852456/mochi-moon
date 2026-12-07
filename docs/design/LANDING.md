# The landing page (2026-12-02, made more inviting 2026-12-08)

A light page. Code: `src/web/landing/` (`landing.ts`, `landing.css`, `siteFacts.ts`). Client only, no sim or server
change. Tests: `tests/e2e/e2e-site.mjs`; the measure: `tests/e2e/landing-measure.mjs`.

A first version (PR #70, not merged) played live fights and five videos. Owner, 2026-12-02: not if it is slow; a
background that moves a little, such as a pattern, is enough; keep the old page or make something better. So the rule
for this page: no row of the measure below may be worse than the page before it.

Owner, 2026-12-08: make the page better and more inviting to play; look at other sites first. That round is the
first three sections below; the 2026-12-02 round follows them.

## What other pages do, second look (opened 2026-12-08, phone 390x844 and desktop 1280x800, nothing submitted)

| Page | First screen on a phone | How fast to play | What we took |
| --- | --- | --- | --- |
| [Lantern Pass](https://lantern-pass.com/) (Thai idle RPG) | a card: one headline, one sentence, Play now, "4 steps to start", then three ticks ("no gas fee", "plays on PC and mobile") | a wallet sign-in stands before the game | the ticks under the button and "start in N steps" with numbers; not the wallet gate, the token button or the dense bar |
| [Sunflower Land](https://sunflower-land.com/) | three words, one sentence, an award, a player count, "Start Farming Free", three ticks (free, no wallet, in browser) | one tap, no wallet | the button says what it costs (free) and the ticks answer the three worries; the count only works because it is real |
| [Pixels](https://www.pixels.xyz/) | logo, one line, three buttons side by side (one cut off), a picture of the world | one tap | one button, not three; the world as the picture |
| [Legends of Idleon](https://www.legendsofidleon.com/) | logo and four equal store buttons, "Play on the web" last | one tap, after choosing among four | one way in |
| [Wordle](https://www.nytimes.com/games/wordle/index.html) | icon, name, the whole game in one sentence ("Get 6 chances to guess a 5-letter word"), Play | one tap | say the size of the game in the sentence: here, wins and minutes |
| [Super Auto Pets (itch)](https://teamwood.itch.io/super-auto-pets) | one "Run game" button, then "at your own pace" | one tap | "stop when you like" is a selling point for an async battler |
| [Cookie Clicker](https://orteil.dashnet.org/cookieclicker/) | the game itself | none | the page is the game: the nearest we can be is one tap and no form |
| [Stardew Valley](https://www.stardewvalley.net/) | eight menu links, then the logo; the pitch is below the fold | no play (store links) | the opposite: no menu before the pitch on a phone |
| [Pokémon Auto Chess](https://pokemon-auto-chess.com/) | three sign-in buttons, "not adapted for mobile" | sign in first | the opposite: no sign-in, and it works on a phone, so say both |
| [Melvor Idle](https://melvoridle.com/) | a sign-in box and a list of languages | sign in first | the opposite, again |

Tiny Glade's page was 22 words and mechabellum.com was "under construction"; nothing taken. Notes and screenshots
were kept outside the repo. Patterns only: no name, art, text or look of another game is used.

What strangers are told on the pages that get them to play:

1. **What it costs to try, on the button or right under it**: free, no sign-up, no wallet, in the browser.
2. **How big it is**: one sentence or one number that says how long the first sitting takes.
3. **What happens after the tap**, in three or four numbered steps with the game's own pictures.
4. **Proof only when it is real**: a count of players or an award; pages without one say nothing.
5. **One way in**: the pages with several equal buttons or a sign-in before play are the weak ones.

## What changed on 2026-12-08

- **The button says the promise**: "Play now" with "free · no sign-up · no wallet" inside it.
- **What a run takes, on the first screen**: about 14 minutes for a 5-win Moon Sprint, about 2 minutes for a day
  (one shop, one fight), 10 heroes. Three tiles on an upright phone, one line on wide screens. The numbers are the
  game's own (`siteFacts.ts` reads `rules.ts` and `daySize.ts`, the same "~14 min" the hero pick shows).
- **How a run goes in three numbered steps**: pick a hero (a new picture of the real hero pick, Sprint chosen), shop
  skills, watch the fight. Then **three sizes of play**: Moon Sprint (start here), Classic, Moon Duel, and "stop after
  any fight, your run waits in the town".
- **The town as the hook between runs**, with the Tower and the Seal beside it (the Seal's own picture is gone; the
  Seal line says both rules: Classic 3 wins or more, a Sprint cleared with 2 losses or fewer).
- **Heroes you can tap**: each shows the one line the hero pick shows for it.
- **Proof, honestly**: "about 20 invited playtesters so far" (docs/FACTS.md, Status) next to a way to send feedback.
  No live count: there is none to quote yet.
- **The page is built in pieces**: the first screen goes in and is painted, then the sections follow one at a time,
  each laid out in its own short step, after the web fonts are there (at most 0.8 s wait), so every section is laid
  out once. One listener takes every tap, so buttons work whenever their section arrives. The play mark on the video
  is drawn in CSS (a ▶ letter made the browser search its fonts).
- Kept: waitlist, feedback, language switch, old share links, events, wiki and playtest links, the night pattern.

## Measure 2026-12-08: main (9ef97c2) and this page, 5 alternating runs each

`node landing-measure.mjs <base> <label>` (tests/e2e), one local server, the build swapped between runs. Phone
390x844 at 4x CPU and desktop 1280x720. Median (range).

| | main | this page |
| --- | --- | --- |
| first paint | 708 ms (684-720) | 488 ms (472-540) |
| largest paint (LCP) | 708 ms (684-720) | 488 ms (472-540) |
| load event | 836 ms (805-887) | 505 ms (445-584) |
| long tasks, total | 465 ms (402-469) | 124 ms (119-134) |
| longest long task | 354 ms (339-362) | 124 ms (119-134) |
| long tasks starting after load | none | none |
| blocking time after first paint | 57 ms (13-61) | 0 ms |
| layout shift (CLS) | 0.0002 (0-0.0002) | 0 |
| first view, own transfer | 260 KB | 205 KB |
| first view, fonts and other outside | 61 KB | 61 KB |
| whole page scrolled, own transfer | 454 KB | 454 KB |
| page height, phone | 8,023 px | 7,867 px |
| phone scroll: long tasks | none | none |
| desktop first paint | 316 ms (268-396) | 284 ms (244-332) |
| desktop scroll, first pass | 149-152 fps, none over 33 ms | 149-151 fps, none over 33 ms |
| desktop scroll, second pass | 149-151 fps | 150-152 fps |
| desktop layout shift | 0.0002 | 0.0002 |
| desktop longest task | 67 ms (62-81) | none over 50 ms |
| desktop first view / whole page, own transfer | 327 KB / 487 KB | 327 KB / 487 KB |
| desktop page height | 6,476 px | 6,251 px |

No row is worse. (The timing rows are the 5 alternating runs; the Seal line was reworded after them, which made the phone page 48 px taller and the script 1 KB bigger: the transfer and height rows are from the final build, and one more run of it gave the same timings.) Three are equal to the kilobyte: the new hero-pick picture (30 KB) and the larger script (+2.5 KB:
the heroes' lines in two languages) take the room the Seal picture (33 KB) gave up. Page heights at the other sizes
looked at (EN / TH): 844x390 5,511 / 5,367 px (main 5,583 / 5,386), 360x640 7,717 / 7,415 px (main 7,802 / 7,558).

Two things tried and dropped: `content-visibility: auto` on the sections cut the load work further but made one long
task while the page was flung through at 4x CPU (main has none); building the sections one per frame left 50 to 65 ms
steps after the load event. Desktop frames are headless (about 150 Hz, not a screen's).

## What other pages do, first look (opened 2026-12-02, desktop and phone, nothing submitted)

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

## Choices (2026-12-02)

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

## Measure 2026-12-02: main (616558f) and the light page, 5 alternating runs each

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
