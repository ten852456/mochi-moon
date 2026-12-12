# Promo trailers, round 2 (Remotion, real game footage only)

No AI video: every frame is the game, captured at device pixel ratio 2 (`../record-v2.mjs`), or the game's own art
(logo, title background). The edit adds the motion: camera moves and crash-zoom punches, one anime-impact frame,
whip-pan / flash / dip cuts, a black beat, Thai captions (blur-slide, Mitr font), the end card (logo slam + CTA), and
cuts on the beat of the game's music (`battle.mp3` 160 bpm, `town.mp3` 72 bpm; grids from `phase.py`).

Shot recipes are adapted from [video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft) (Apache-2.0)
cards: `trailer-grammar-moves` (trailer-bumper black beat), `camera/crash-zoom-punch` (impact variant: 6f ease-in
log-zoom, 14px·e^(−t/1.8) shake), `effects/impact-feedback` (anime-impact: 3f negative + speed lines + RGB split),
`transition/shot-transitions` (whip-pan, flash-cut), `typography/blur-slide` (one progress for y / blur / opacity,
4f between words), `effects/slam-entrance-moves` (score-slam for the logo). `src/Polish.tsx` (easing helpers) is
copied from that repository's `demos/_fixtures/Polish.tsx` and is not committed here.

```bash
# 1. fights staged from the real engine, then the footage (local server, temp data)
npx tsx tools/promo/stage.ts > ~/mochi-promo/v2/staged.json
node tools/promo/record-v2.mjs --serve --views wide,tall
# 2. a Remotion project outside the repo
cp -r tools/promo/remotion ~/mochi-promo/v2/remotion && cd ~/mochi-promo/v2/remotion
cp <video-shotcraft>/demos/_fixtures/Polish.tsx src/ && npm install
mkdir -p public/rec public/fonts public/sfx    # rec/wide-*.mp4, rec/tall-*.mp4 (hard links of the captures),
                                               # Mitr TTFs, the game's sfx/*.mp3, music, logo.webp, bg-title.webp
# 3. storyboard (one still per shot), then the films (+ a no-music version for each)
node storyboard.mjs Hype916 ../qa/sb 40,120,163,197,258,310,378,427,475,555
npx remotion render src/index.ts Hype916 out/hype-9x16.mp4
npx remotion render src/index.ts Hype916 out/hype-9x16-nobgm.mp4 --props=props-nobgm.json
```

Compositions: `Hype4x916`, `Hype4x45` (round 4, current: round 3 plus a Thai-first hook readable on frame 0, the loop
bar above the Reels caption zone, plated captions, a longer town shot, stickers of the game's chibi heroes and bosses
cut from `src/web/public/assets/img/site/heroes.webp`, `monsters.webp`, `group-compact.webp`, `chest.webp`,
`stardust.webp` into `public/stickers/`, and a 2 s end card with the live address from README / docs/FACTS.md);
`Hype3x916`, `Hype3x45` (round 3: the hype cut with the genre in the first seconds, the core
loop bar 1 pick → 2 shop → 3 auto-battle, a depth split screen of one hero with two builds from `stage.ts --pair
witch:ice/poison`, and a variety montage of modes, Tower zones and bosses, town, Market, Daily Event and Moon Gift),
`Hype916`, `Hype45` (round 2 direction A), `Cozy916`, `Cozy45` (round 2 direction B, "one day in Mochi Moon"). Shot lists live in `src/films.tsx` (frames written in beats); `src/engine.tsx` draws a shot from a capture
with a camera (source point at the frame centre + zoom), a `clip` that cuts away the site header and the fight
buttons, and a blurred copy of the same frame behind a wide band. After rendering, loudness goes to −14 LUFS with
`ffmpeg -af loudnorm=I=-14:TP=-1.5`. Remotion has its own licence (free for individuals and small teams).

## Round 5: Thai voiceover

`Hype5x916` / `Hype5x45` are the round-4 cut with one more beat on the end card. The voice is Gemini TTS
(`gemini-3.8-flash-tts`, voice Achird, 1.12x tempo, the customer-video skill's setup): `voice/vo.mjs` voices each line
of `voice/lines-v5.json` and Gemini ASR listens to it back (lines that come back wrong get a reading spelling, e.g.
"โม-จิ มูน" for Mochi Moon). Render the cut with `--props=props-nobgm.json` (its audio is then the game's sound effects
only) and mix with `mix-vo.mjs`: music ducked under the voice (sidechain), plus `-nobgm` (voice + effects) and
`-novoice` (music + effects), each two-pass loudness-normalised to -14 LUFS / -1.5 dBTP. The script is
`voice/script-v5.txt`.

English cut on English game footage: record with `PROMO_OUT=<folder> node tools/promo/record-v2.mjs --serve --lang en ...`
(staged replay names in English), hard-link the captures into `public/rec-en/`, render `Hype5enui916` / `Hype5enui45`
(start times for the English captures in `EN_T0`), mix with the English lines, and run `voice/thai-check.mjs` on frame
contact sheets to catch leftover Thai.
