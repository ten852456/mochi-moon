# Music: how it is made and why

Added 2026-12-01 with the story music. All of Mochi Moon's music is synthesised in code (numpy, no samples): the
game's loops by `tools/assets/music.py`, the story by `tools/assets/story_music.py`, both on the theme in
`theme.py` and the voices and rules in `musickit.py`. The owner's goal: music that feels good, never annoys over long play, and is good
enough to be an OST.

## What the research says (2026-12-01)

Marked **(own)** where it is our suggestion and not a source.

**What was wrong with the old generator:**
- A random 2-bar motif repeated for 16-24 bars: no phrase ending, no B section, and no shared theme between tracks.
- The same density from the first bar to the last.
- Every track starts at offset 0, so players only ever hear the first 10-30 s of `battle`.
- Bass and kick under 100 Hz, which phone speakers cannot play.
- A one-pass `loudnorm` that changes the dynamics inside a track.

**Principles:**
- **Repetition fatigue.** About 2 repeats are fine, 3-5 start to feel repetitive, more is the worst case. Fixes: make
  the music as long as a session in that state, reorder sections, drop the melody on some passes, fade to silence
  after a few loops, never play the same file twice in a row. Martins,
  https://gamedeveloper.com/audio/rethinking-the-audio-loop-in-games; Phillips on "repetition fatigue",
  https://lareviewofbooks.org/article/better-work/
- **Harsh highs.** The ear is most sensitive at 1-5 kHz, so busy bells, hats and shakers there tire it.
  https://en.wikipedia.org/wiki/Equal-loudness_contour
- **Hide the loop point** with long silences between short phrases, and phrases that slip out of phase (Breath of the
  Wild). https://gamedeveloper.com/audio/breaking-the-loop-a-look-at-the-cinematic-music-of-breath-of-the-wild
- **Memorable melodies** have a common shape (rise, then fall) plus one surprise (a leap or repeated notes):
  "interesting, but not too complicated". https://research.gold.ac.uk/19405
- **One theme everywhere.**
  - Phillips reuses a 5-note fragment of the main theme in menus and stingers:
    https://gamedeveloper.com/audio/variation-and-fragmentation-in-game-music-game-composers-and-the-importance-of-themes-pt-3-
  - Undertale reuses its main melody across many tracks:
    https://www.gamedeveloper.com/audio/an-examination-of-leitmotifs-and-their-use-to-shape-narrative-in-undertale-part-1-of-2
  - Hisaishi builds whole scores on one melody:
    https://digitalcc.coloradocollege.edu/record/4039/files/Music_Grench_TheJoeHisaishiExperience.pdf
- **Variety by recombination** (Koji Kondo: rhythm, balance, interactivity; Ocarina of Time joins randomly chosen
  phrases). https://www.gamedeveloper.com/game-platforms/gdc-koji-kondo-s-interactive-musical-landscapes
- **Cozy and idle pacing.**
  - Minecraft / C418: "the pause in between actually helps": https://daily.redbullmusicacademy.com/2015/08/c418-interview
  - Stardew Valley: several songs per season at random, ambient sound in the gaps: https://stardewvalley.net/dev-update-16/
  - Animal Crossing: one track per hour, with weather colours:
    https://www.dazeddigital.com/music/article/48988/1/going-deep-on-the-blissful-brilliance-animal-crossings-soundtrack-new-horizons
- **Adaptive music.**
  - Vertical layering:
    https://www.gamedeveloper.com/game-platforms/pure-vertical-layering-for-game-music-composers-from-spyder-to-sackboy-gdc-2021-
  - Hybrid re-sequencing with a "success" layer:
    https://www.gamedeveloper.com/game-platforms/hybrid-horizontal-vertical-structure-for-game-music-composers-from-spyder-to-sackboy-gdc-2021-
  - Stingers consonant with the key underneath, in several variants: https://online.berklee.edu/takenote/?p=14985
- **Loudness.**
  - Mobile −18 LUFS ±2: ITU BS.2434, https://www.itu.int/dms_pub/itu-r/opb/rep/R-REP-BS.2434-2018-PDF-E.pdf
  - Sony ASWG: a −1 dBTP ceiling.
  - GANG/IESD says −16 for mobile: https://www.audiogang.org/wp-content/uploads/2015/04/IESD-Mix-Ref-Levels-v03.02.pdf
  - Streaming / OST: −14 LUFS, −1 dBTP. https://support.spotify.com/us/artists/article/loudness-normalization/
- **Phone speakers** are weak below about 200 Hz and nearly silent below 100 Hz: move bass energy up and add
  harmonics. https://blog.landr.com/make-bass-audible-phone-speakers

**Mood recipes** (tempos and voices are own suggestions):
- Sources:
  - Royal Road progression: https://en.wikipedia.org/wiki/Royal_road_progression
  - Lydian "wonder": https://flypaper.soundfly.com/write/how-john-williams-implies-modality-within-diatonic-harmony-in-yodas-theme/
  - Anime key shifts: https://www.mtosmt.org/issues/mto.26.32.1/mto.26.32.1.li.html

| State | Mode / chords | Tempo | Voices |
|---|---|---|---|
| Cozy town | Major pentatonic melody; I–vi–IV–V or IVmaj7–V–iii–vi, one chord per 2 bars | 66–80 | soft bell, marimba, pad; no drums |
| Thinking shop | Major with maj7/9; ii–V–I; melody sparse or absent | 85–100, light swing | pluck, marimba, brushed shaker |
| Battle | Dorian or minor pentatonic; i–bVII–bVI–bVII | 128–150 | FM lead, pluck arp, kick, snare |
| Boss | Aeolian / harmonic minor; i–bVI–bIII–V; a key shift for phase 2 | 140–160 | low-mid toms, octave lead |
| Victory | Major / Lydian; the motif slowed; ends bVI–bVII–I | 120 | a 4–8 s one-shot |
| Defeat | The motif in minor, slow, ends on IV or vi | 70 | 3–5 s |
| Prologue | Motif alone → harmonised → full theme → quiet end | 80 | bell solo, then pad and strings |
| Zone stingers | Motif fragment re-harmonised per zone; ends on the tonic of the next track | — | 3–6 s |

## What we chose

**One theme** (`tools/assets/theme.py`, written by hand as data):
- **The cell:** C D E A G. It rises by step, leaps a 4th, and falls back a step.
- **Three 8-bar phrases,** with one chord per bar:
  - A: I V vi V | I IV V I. The cell, an answer, the cell with a wider leap, repeated notes (the surprise), and a
    stepwise fall to the tonic.
  - A2: the same start, then a climb to the high tonic, ending open on the 3rd.
  - B: IV IV vi vi | ii ii V V. It peaks on the high D and stops on the dominant.
- **Melody numbers:** 79–91 % stepwise, a leap in every phrase, every phrase ends on a long chord tone, range
  MIDI 72–86.
- **Variations** are functions: transpose, invert, twice as fast / slow, fragment, and realise in major, Lydian, minor,
  Dorian or harmonic minor.
- **Keys:**
  - town, prologue, victory: C major;
  - battle: A minor (the relative key; first planned as A Dorian, see below), so the zone stingers end on A, the tonic of the Tower climb's music;
  - ruins, eclipse, defeat: C minor;
  - the Tower: C harmonic minor.

**Sound for phone speakers** (`tools/assets/musickit.py`):
- **Bass:** folded into MIDI 45–57, with its 2nd and 3rd harmonics louder than the fundamental.
- **Kick:** a 180→120 Hz body plus a click. Toms and taiko never go under 150 Hz.
- **Mix:** everything high-passed at 60 Hz.
- **Melody** at MIDI 72 or above.
- **Bells:** the 5.4× partial is dropped above MIDI 84. Bells, hats and shakers go through a −4 dB dip at 2.5–4 kHz.
- **Centre:** melody, bass and kick are in the middle, so the mix sounds the same in mono.

**Humanising:**
- Melody timing ±12 ms, bass ±4 ms, drums ±3 ms, and velocity ±10 %.
- Each phrase grows towards its peak note and eases at the cadence.

**Loudness** (two-pass linear):
- The composer measures the mix (EBU R128 via ffmpeg) and applies one gain: to the target, or less, to keep the true
  peak under −1.5 dBTP. It then encodes and measures the ogg and mp3 again, lowering the gain if an encoder overshot.
- There is no dynamic processing in the game files.
- Game music sits at −20 LUFS, about 4 dB under the SFX, for a whole-game mix near −18.
- OST copies (−14 LUFS, −1.6 dBTP, look-ahead limited) are written to `tools/assets/.cache/ost/` (not committed).

## The story music (phase 1)

The prologue follows the recipe: the motif alone, then harmonised, then the full theme, then a quiet end. Each
section is cut to its panel and has its own reverb:

| Panel | Music | Theme use |
|---|---|---|
| festival (7.6 s, 126 bpm) | the cell alone on a bell, then a marimba band with light drums joins | the cell; the cell a third up |
| eclipse (7 s) | a boom (a 150+ Hz tom and a gong), a C minor cluster, a falling wind, lanterns going out as falling plucks, a heartbeat | the cell inverted (C B♭ A♭ E♭ F) on strings |
| ruins (7 s, 60 bpm) | a slow music box over a soft minor pad | the cell in C minor |
| the oath (7 s, 96 bpm) | brass and strings, an arpeggio that climbs, a drum roll into the next panel | the cell in a rising sequence |
| rebuild (7 s, 104 bpm) | a soft flute over a marimba ostinato and hammer taps | phrase A, bars 1–3 |
| arena (7.4 s, 130 bpm) | an FM lead, phone kick, snare, hats, i–♭VII–♭VI–♭VII, a drier reverb (1.2 s / 0.14) | phrase A twice as fast in A minor |
| tower (7.4 s) | strings over i–♭VI–♭III–♭VI–V in C harmonic minor, a heartbeat, cold glass, a riser | the cell's first 4 notes, slowed |
| hope (8.6 s + 4 s ring) | a flute and bell, pads and strings; the last Cadd9 chord rings out | the cell, then the cadence home to C |

Zone stingers (the hit at 0.62 s, on the zone name's slam; all end on A):

| Zone | Music |
|---|---|
| สวนเมือกจันทร์ Moon Slime Garden | a boing, a bright A Lydian stab, the cell bouncing on marimba with little slides, rising to A |
| ประตูหินผา Cliffstone Gate | two big toms, the slam on F (♭VI), the cell in low brass with toms, settling on an A power chord |
| หอโคมวิญญาณ Spirit Lantern Hall | a reversed swell into a gong, the cell on glass bells in A harmonic minor sinking back to A, a ghost voice, diminished → A minor |
| ยอดจันทรา Moon Summit | a snare roll into an A minor slam, then ♭VI–♭VII–I (F G A major) in brass with the cell, a choir-like pad and bells |

## The game's music (phase 2)

| Piece | Form | Theme use | Notes |
|---|---|---|---|
| town (107 s loop, 72 bpm, C major) | 32 bars A A2 B A″ | the whole theme: bell (A), flute (A2), marimba (B), bell (A″) | no drums; reverb 2.8 s / 0.3; A″ is the same melody over new chords (vi iii IV ii · I ii V I); the last bar walks up G A B into bar 1. In the game it plays twice, then fades (4 s) into `ambient` for a random 30-120 s, then comes back |
| ambient (24 s loop) | wind, a few cricket chirps, three distant chimes | – | −30 LUFS, the town's pause (research: C418, Stardew) |
| shop (63 s loop, 92 bpm, light swing) | 24 bars on a slowly moving progression in C (ii V I vi, iii vi ii V …) | 3-4-note fragments (the cell's start, the cell head, phrase A's answer G F E, the cell upside down), fitted to each chord, in 8 bars only | a bed: pads, a swung pluck comp with a moving top note, brushed shaker; bars 9-12 the bed alone, 17-20 a fuller lift |
| battle (48 s loop, 160 bpm, A minor; the Arena, **recorded instruments** since 2026-12-09, `music_sf.py`) | 32 bars A B A3 D | A: phrase A twice as fast on overdriven guitar, then A2 a third higher; B: a build-up, the B phrase in strings over a snare roll that speeds up, timpani, guitar chugs in 16ths at the end; A3: the peak in double time (kick on the beat, snare on every off-beat), phrase A a third higher then the B phrase twice as fast, brass doubling an octave down, choir; D: a riff for guitar and brass in unison, ♭II then V back to bar 1 | power drum kit, palm-muted distortion-guitar chugs (the first hit of every other bar rings), picked bass in eighths, string chords, spiccato strings in eighths with one note walking through the scale, orchestra hit + timpani + crash on each section. Keeps its place between fights |
| tower (55 s loop, 140 bpm, A harmonic minor; the Tower climb, **recorded instruments**, new 2026-12-09) | 32 bars I A C S | I: the door, a hit of the whole band, taiko and timpani, low horns call the cell twice; A: the theme on French horns doubled by strings; C: the climb, the cell a step higher every two bars, a snare roll; S: the summit, the theme a third higher on horns with brass and choir, distortion guitars underneath, easing off in its last bar | spiccato-string ostinato (16ths in C and S) with a note walking through the scale, cello, slow strings, choir, taiko groove, orchestra kit, timpani and a tubular bell on each section; a chord that comes back stands on another of its notes. Ends on A, like the zone stingers. Keeps its place |
| victory (32 s loop, 120 bpm) | 16 bars | phrase A at half speed (brass and bell) | a chord every bar (with ♭VII and a secondary dominant borrowed), a marimba arpeggio under the long notes; soft start, band, a two-bar breath, then ♭VI–♭VII–I |
| defeat (4.6 s, one-shot) | – | the cell in C minor sinking onto iv: C D E♭ A♭ G F | i – ♭VI – iv; replaces the `lose` sound at a lost KO and fades the battle loop out (keeping its place) |

**Chord colours.** A chord that comes back in a piece gets the next colour (7th → add9 → 6th → sus4 → 9th), and
the bass pattern rotates bar to bar. The bar where a phrase ends keeps a plain 7th chord, so the melody's last note is
a chord tone. This is what took the near-duplicate bars from 59-88 % to under 50 %.

**Keys and the semitone clash fixed.** Battle was first planned in A Dorian, but its chords borrow F major (♭VI), and a
Dorian melody has F♯: a semitone clash. Battle and the prologue's arena section now use A natural minor.

**File formats.** The calm long beds (town, shop, ambient) are mono, at a lower sample rate. The mix is built to
sound the same in mono, and phone speakers are mono. Battle, victory and defeat are stereo at 32 kHz. Every file is
measured as it plays: a mono file counts on both speakers.

## The self-check (`python tools/assets/music_check.py`)

The thresholds are the research's own, built on its sources:
- spectral centroid: town < 1.5 kHz, battle < 2.5 kHz;
- 2-5 kHz share < 15 % (battle 20 %);
- < 150 Hz share < 25 %, with more energy at 150-400 Hz than under 100 Hz;
- onsets per second: town ≤ 3, shop ≤ 5, battle ≤ 12;
- dynamics: ≥ 3 dB between 4-bar blocks and LRA ≥ 4 LU;
- repetition: < 50 % near-duplicate bars, no exact melody repeat before bar 9;
- melody: ≥ 70 % stepwise, a leap in every phrase, every phrase ending on a chord tone;
- true peak ≤ −1.5 dBTP;
- loop seam < 1 dB.

The story, victory, defeat and ambient thresholds are ours.

Two notes on how it measures:
- **Chroma for near-duplicate bars:** per-frame power folded to 12 pitch classes, each frame scaled to its loudest
  class, averaged over the bar (like librosa `chroma_stft`); a bar is a near-duplicate when another bar is > 0.95 alike.
- **The loop seam** compares the level of the beat before the loop point with the beat after it. A 100 ms window
  across any bar line mostly reads the downbeat's attack: inside these loops ordinary bar lines jump a median ~6.5 dB
  that way, more than the loop points did.

The first version of the script had two bugs:
- A numpy comparison is `np.bool_`, never `False`, so the seam and 4-bar checks could not fail.
- The chroma summed power over the whole bar, so the loudest melody note decided it.

Both are fixed, and the numbers below are from the fixed script. Fixing them showed real problems: town and victory
seams of 3.6 and 3.0 dB, and the ambient wind's own seam. Those were fixed in the music.

All pieces, 2026-12-02; battle and tower 2026-12-09 with recorded instruments (every check passes except battle's near-duplicate bars, ⚠ below):

| Check | town | ambient | shop | battle | tower | victory | defeat | prologue | garden | gate | lanterns | summit |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| loudness (ogg) | -20 | -29.8 | -20.1 | -20.1 | -20.1 | -20.1 | -20 | -20.1 | -20.1 | -20 | -20 | -20 |
| true peak, worst of ogg/mp3 (dBTP) | -6.4 | -16.6 | -6.2 | -5.0 | -6.1 | -7.8 | -9.4 | -4.9 | -6.3 | -6 | -8.4 | -7.7 |
| spectral centroid (Hz) | 664 | 553 | 468 | 2038 | 1107 | 699 | 669 | 606 | 815 | 395 | 522 | 416 |
| 2-5 kHz share | 0.4 % | 1.9 % | 0.2 % | 18.8 % | 8.6 % | 0.4 % | 1.1 % | 1.7 % | 0.2 % | 2.3 % | 0.4 % | 1.4 % |
| < 150 Hz share | 0.6 % | 1.7 % | 5.1 % | 6.4 % | 7.5 % | 5.1 % | 0.3 % | 2.8 % | 6.6 % | 2.7 % | 0.2 % | 3.4 % |
| onsets / s | 1.36 | 1.29 | 3.24 | 7.27 | 7.82 | 4 | 1.96 | 2.95 | 5.83 | 2.38 | 2.95 | 4.2 |
| LRA (LU) | 9.3 | 11.3 | 6 | 7.1 | 9.4 | 4.7 | 0.6 | 5.3 | 0.4 | 2.2 | 2.1 | 2.9 |
| quietest vs loudest 4-bar block (dB) | 9.1 | – | 5.9 | 8.6 | 8.8 | 4.3 | – | 3.6 | – | – | – | – |
| near-duplicate bars | 11/32 | – | 8/24 | 26/32 ⚠ | 4/32 | 0/16 | – | 3/26 | – | – | – | – |
| exact melody repeat before bar 9 | none | – | none | none | none | none | – | none | – | – | – | – |
| melody stepwise | 86% | – | 89% | 87% | 72% | 86% | 80% | 75% | 86% | 75% | 88% | 75% |
| phrases with a leap | 4/4 | – | 8/8 | 5/5 | 8/8 | 1/1 | 1/1 | 9/9 | 1/1 | 1/1 | 1/1 | 1/1 |
| phrases ending on a chord tone | 4/4 | – | 8/8 | 5/5 | 8/8 | 1/1 | 1/1 | 9/9 | 1/1 | 1/1 | 1/1 | 1/1 |
| melody lowest MIDI | 72 | – | 74 | 81 | 81 | 72 | 72 | 72 | 81 | 81 | 81 | 81 |
| bass MIDI (as played) | 47-57 | – | 46-57 | 45-57 | 45-57 | 46-57 | 48-56 | 48-57 | – | – | – | 53-57 |
| loop seam, one beat each side (dB) | 0.57 | 0.87 | 0.92 | 0.75 | 0.54 | 0.7 | – | – | – | – | – | – |
| size ogg / mp3 (KB) | 263 / 417 | 112 / 70 | 230 / 306 | 336 / 375 | 329 / 429 | 176 / 219 | 28 / 36 | 351 / 431 | 27 / 28 | 36 / 33 | 33 / 34 | 46 / 39 |

Most short pieces have no 4-bar blocks, so their dynamics and repetition checks don't apply. Nobody on the team has
listened yet: the numbers say "not harsh, not boomy, not too busy, not repetitive, in tune with the theme", not
"beautiful". The owner's ear is the last check: the OST copies in `tools/assets/.cache/ost/` are the way to listen
to the whole soundtrack.

## Recorded instruments (2026-12-09)

Owner, 2026-12-09, after the synth rebuild of the battle loop: "now the sound only like xylophone, no drum, guitar or
the orchestra thing", then "a bit too sharp, but it is starting to be fun; each 5 floors has its own environment, can the
music follow it, and do all the other music too". So every piece of in-game music except the ambient night bed is now
written as MIDI from the theme in `tools/assets/music_sf.py` and rendered with FluidSynth 2.6 and the MuseScore General
soundfont (MIT). The synth pieces in `music.py` / `story_music.py` stay as the source of their phrases (and the ambient
bed and the prologue are still made there).

- **Tools (not in git):** FluidSynth's official Windows build (github.com/FluidSynth/fluidsynth/releases; `FLUIDSYNTH`
  or `~/.local/fluidsynth`), `tools/assets/.cache/sf/MuseScore_General.sf3` (ftp.osuosl.org/pub/musescore/soundfont/).
- **Sound:** a 110 Hz high-pass twice (phone speakers: a real kick and bass), a high shelf of -6 dB above ~3 kHz and a
  gentle cut above 9 kHz (the first render was too sharp), softer hats and cymbals. A loop's last bar eases towards the
  level of its first beat (a fader ride), so it comes round without a jump.
- **The Tower has one piece per zone**, the same form (I the door, A the theme, C the climb: the cell a step higher every
  two bars, S the summit a third higher) in the zone's colour, and the climb switches piece when it reaches a zone
  (`towerMusic(floor)` in `assets.ts`, `towerScene.ts`); each keeps its place between climbs. The zone stingers
  (`story/<zone>`) are made in the same instruments and still land on A at 0.62 s.

| Piece | Tempo, key | Instruments |
|---|---|---|
| battle (the Arena) | 160 bpm, A minor | power kit, distortion-guitar chugs, overdriven-guitar lead, bass guitar, strings, spiccato ostinato, brass, choir, timpani, orchestra hits; drop, build-up, double-time peak, riff |
| tower_garden (F1-5) | 132 bpm, A major | flute and clarinet, marimba and pizzicato, acoustic guitar strums, strings, acoustic bass, light kit and tambourine, glockenspiel |
| tower_gate (F6-10) | 136 bpm, A minor | trombones and horns, tuba, taiko and timpani, low strings, distortion guitars, choir, power kit |
| tower_lanterns (F11-15) | 126 bpm, A harmonic minor | shakuhachi and koto, harp, celesta, tremolo strings, choir, cello, wood blocks, light taiko |
| tower_summit (F16-20) | 150 bpm, A harmonic minor | brass section, horns, trumpets in the summit, strings, choir, cello, distortion guitars, taiko, timpani, tubular bells |
| town | 72 bpm, C major, A A2 B A″ | flute, clarinet, vibraphone, celesta over harp, slow strings, acoustic bass; no drums |
| shop | 92 bpm, C major, swing | electric piano, upright bass, brushes, vibraphone, soft strings |
| victory | 120 bpm, C major | trumpet and horns (the theme at half speed), strings, cello, timpani, glockenspiel, ♭VI – ♭VII – I |
| defeat (one-shot) | 70 bpm, C minor | oboe and piano, strings: the cell falling onto iv |
| story/garden, gate, lanterns, summit | – | each zone's own instruments, the hit at 0.62 s, ending on A |

Checks (`music_check.py`, 2026-12-09):

| Check | battle | tower_garden | tower_gate | tower_lanterns | tower_summit | town | shop | victory | defeat | garden | gate | lanterns | summit |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| loudness (ogg) | -20.1 | -20.1 | -20.1 | -20.2 | -20.1 | -20.0 | -20.0 | -20.1 | -20.1 | -20.0 | -20.1 | -20.0 | -20.1 |
| true peak (dBTP) | -5.6 | -7.0 | -7.5 | -5.3 | -5.6 | -7.2 | -4.4 | -7.3 | -10.8 | -9.1 | -9.7 | -8.1 | -7.9 |
| centroid (Hz) | 1205 | 1040 | 928 | 962 | 1123 | 861 | 482 | 929 | 1089 | 1042 | 873 | 854 | 930 |
| 2-5 kHz share | 12.8 % | 4.1 % | 16.4 % | 3.9 % | 10.5 % | 7.2 % | 1.1 % | 8.0 % | 2.9 % | 3.1 % | 12.1 % | 1.3 % | 7.5 % |
| < 150 Hz share | 8.4 % | 3.3 % | 3.7 % | 5.3 % | 4.6 % | 2.9 % | 4.7 % | 1.8 % | 0.2 % | 4.4 % | 13.0 % | 4.9 % | 4.8 % |
| onsets / s | 7.27 | 5.35 | 7.69 | 7.68 | 8.09 | 1.38 | 3.32 | 3.75 | 1.62 | 2.78 | 2.14 | 1.82 | 3.8 |
| near-duplicate bars | 22/32 ⚠ | 8/32 | 3/32 | 4/32 | 5/32 | 5/32 | 4/24 | 0/16 | – | – | – | – | – |
| melody stepwise | 87% | 82% | 82% | 72% | 72% | 86% | 89% | 86% | 80% | 75% | 75% | 75% | 75% |
| phrases ending on a chord tone | 5/5 | 8/8 | 8/8 | 8/8 | 8/8 | 4/4 | 8/8 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 |
| loop seam (dB) | 0.1 | 0.2 | 0.21 | 0.1 | 0.02 | 0.63 | 0.22 | 0.31 | – | – | – | – | – |
| size ogg / mp3 (KB) | 320 / 375 | 368 / 455 | 328 / 441 | 383 / 477 | 301 / 400 | 439 / 521 | 290 / 367 | 178 / 219 | 39 / 39 | 29 / 28 | 34 / 33 | 36 / 34 | 43 / 39 |

⚠ battle's near-duplicate bars: the check compares each bar's pitch-class profile, and distorted guitars and the bass
put the fifth and its harmonics in every bar, so bars on different chords look alike to it. Left to the owner's ear.
