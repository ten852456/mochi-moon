# Story: the prologue and the Tower zone intros

Added 2026-12-01 (branch `feat/story-anim`). Code: `src/web/features/story/` (`storyData.ts` words and camera moves,
`story.ts` the player, `story.css`). Display only: nothing here touches a fight, a run or the town.

## The tale (what every other text should agree with)

1. Long ago the **moon-festival town** glowed every night; the Moon Rabbit pounded mochi without end.
2. One night the **Dark Eclipse** (คราสมืด) swallowed the moon and a cold wind blew the lanterns out.
3. By morning the town lay in ruins: the lumber yard, the mine and the shrine broken (the new-player ruin start).
4. The **mochi heroes** swore to bring the moonlight back.
5. By day they rebuild the town with wood, ore and crystal (the idle town).
6. By night they fight in the **Moon Arena** to prove their strength to the Moon (runs, Ranked).
7. At the top of the **Tower** the stolen moonlight waits, past monsters floor by floor (the Tower; Moonstone from F20
   are pieces of it).
8. Each season the darkness returns; when the whole town stands together at the **monument**, the moon never goes out
   (the season monument and the end-of-season calamity, `docs/design/FARM.md`).

Tower zones (5 floors each, the boss names come from `src/sim/monsters.ts`; `tests/story-check.ts` checks them):

| Zone | Floors | Boss |
|---|---|---|
| สวนเมือกจันทร์ Moon Slime Garden | F1–F5 | แม่สไลม์ยักษ์ Big Mama Slime (F5) |
| ประตูหินผา Cliffstone Gate | F6–F10 | โกเลมเฝ้าประตู Gate Golem (F10) |
| หอโคมวิญญาณ Spirit Lantern Hall | F11–F15 | วิญญาณตะเกียง Lantern Wraith (F15) |
| ยอดจันทรา Moon Summit | F16–F20 | ไฮดราจันทรา Moon Hydra (F20) |

## When it plays

- **Prologue** (8 panels, 59 s): on a first visit, before the guided tutorial (`initGuide` in
  `features/tutorial/guide.ts`), after a small Watch / Skip card (that tap also lets the narration play). Remembered in
  `localStorage['mm.story.prologue.v1']` however it ends. Players who already saw the guide are not shown it; anyone
  can replay it from "? How to play".
- **Zone intro** (one panel, about 6 s): the first time the climb scene enters F1, F6, F11 or F16
  (`TowerScene.play` waits for `zoneIntro(n)` before the floor's fight). Remembered in `mm.story.zones.v1`; zones seen
  can be replayed from "? How to play".
- Skip at any time (button, Esc); tap, Space, Enter or → for the next panel; panels move on by themselves.

## How it moves (cheap on low-end phones)

One HTML overlay, two image layers that crossfade. Each panel has a start and end camera (shift + zoom) played with
the Web Animations API on `transform`; the shift is clamped to what the zoom leaves around the image, so no edge shows.
A breathing glow (opacity), and a particle layer (≤ 16 `<i>`, a CSS loop on transform / opacity) that drifts against
the camera as a cheap parallax. Zone intros add speed lines (one rotating conic gradient), a flash, the name slamming
in and a short shake.

- Low graphics tier: no particles, glow or speed lines. Medium: 60 % of the particles.
- `prefers-reduced-motion`: no pan, zoom, shake, speed lines or particles; fades only.
- Images (`assets/img/story/*.webp`, ≤ 100 KB each) are fetched only when the story plays, the next panel while the
  current one shows; a panel waits at most 2.5 s for its image.
- Voice (`assets/voice/<th|en>/story/<key>`) is fetched when its panel plays; a missing clip is silent.

## Music

Made in code by `tools/assets/story_music.py` from the game's main theme (`tools/assets/theme.py`); what each
piece is and the numbers from `tools/assets/music_check.py` are in `docs/design/MUSIC.md`. Files in
`assets/music/story/`, fetched when the story opens and let go when it ends.

- **The prologue score** (`prologue`, one 63 s file): eight sections cut to the panel times (`PANEL_MS` in the script;
  `tests/story-check.ts` fails if they differ from `storyData.ts`). On every panel change the player checks where the
  score is: within 0.5 s of the panel's cue it plays on; after a skip or a slow image it fades out in 0.25 s and starts
  again at the cue (a start that waited for the file begins as much later in the file, so it stays in step).
- **Zone stingers** (`garden`, `gate`, `lanterns`, `summit`, 3.6-5 s): start with the zone panel; the hit is at
  0.62 s, when the zone name slams in (`story.css`). A stinger that loads late starts that much into the file, so the hit
  still lands on the slam.
- **The game's music**: the loop (town, arena …) fades out when the story opens and comes back when it ends; a loop the
  game asks for meanwhile waits for the end. Story music goes through its own bus under the music volume (and mute),
  so the player's settings apply. Under a narration clip that bus ducks to 35 % and comes back after it.
- Ending: done = a 1.4 s fade (the last chord rings), skipped = 0.8 s.

## Voice

Lines: `tools/assets/story-voice-lines.json` (written from `storyData.ts` by `npx tsx tests/story-check.ts --write`;
the check fails when the two differ). Not voiced yet (needs the Gemini key). To make them:

```bash
export GEMINI_ENV_FILE=/path/to/.env
node tools/assets/voice.mjs gen th Zephyr --set story && node tools/assets/voice.mjs asr th Zephyr --set story
node tools/assets/voice.mjs gen en Zephyr --set story && node tools/assets/voice.mjs asr en Zephyr --set story
node tools/assets/voice.mjs export --set story     # -> src/web/public/assets/voice/<th|en>/story/*.ogg + .mp3
```

The panels last 6–8.6 s; a clip longer than its panel is cut by the next one, so check the lengths after `gen`.
